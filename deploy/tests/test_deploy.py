"""deploy/deploy.py 的纯判定单元测试（不碰 docker / 不写部署文件）。

跑法：python3 -m unittest discover -s deploy/tests -p 'test_*.py' -v
CI 在 backend-test 之后单独跑这一步；Node 的两个 dry-run 判据物在 deploy/tests/*.test.mjs。
"""

from __future__ import annotations

import argparse
import importlib.util
import os
import sys
import tempfile
import unittest
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import Mock, patch

HERE = Path(__file__).resolve().parent
MODULE_PATH = HERE.parent / "deploy.py"
spec = importlib.util.spec_from_file_location("deploy_cli", MODULE_PATH)
assert spec and spec.loader
deploy = importlib.util.module_from_spec(spec)
sys.modules["deploy_cli"] = deploy
spec.loader.exec_module(deploy)


class LibreOfficeAppArmorTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        root = Path(self.temporary.name)
        self.source = root / "docker-libreoffice"
        self.source.write_text("profile docker-libreoffice {}\n", encoding="utf-8")
        self.apparmor_root = root / "apparmor.d"
        self.profiles = root / "profiles"
        self.profiles.write_text("docker-libreoffice (enforce)\n", encoding="utf-8")
        self.unix_feature = root / "af_unix"
        self.unix_feature.write_text("yes\n", encoding="utf-8")
        self.deployer = deploy.Deployer.__new__(deploy.Deployer)
        self.deployer.libreoffice_enabled = True
        self.deployer.run = Mock(return_value=SimpleNamespace(returncode=0, stdout="", stderr=""))
        constants = patch.multiple(
            deploy,
            APPARMOR_PROFILE_SOURCE=self.source,
            APPARMOR_ROOT=self.apparmor_root,
            APPARMOR_PROFILES=self.profiles,
            APPARMOR_UNIX_FEATURE=self.unix_feature,
        )
        constants.start()
        self.addCleanup(constants.stop)
        which = patch.object(deploy.shutil, "which", side_effect=lambda name: f"/usr/bin/{name}")
        which.start()
        self.addCleanup(which.stop)

    def test_disabled_profile_does_not_touch_host(self):
        self.deployer.libreoffice_enabled = False
        self.deployer.ensure_libreoffice_apparmor_profile()
        self.deployer.run.assert_not_called()
        self.assertFalse(self.apparmor_root.exists())

    def test_installs_generated_abi_and_profile_then_loads_parser(self):
        self.deployer.ensure_libreoffice_apparmor_profile()
        profile = self.apparmor_root / deploy.APPARMOR_PROFILE_NAME
        self.assertEqual(profile.read_text(encoding="utf-8"), self.source.read_text(encoding="utf-8"))
        commands = [call.args[0] for call in self.deployer.run.call_args_list]
        self.assertEqual(commands[0][:3], ["/usr/bin/aa-features-abi", "-x", "-w"])
        self.assertEqual(commands[1], ["/usr/bin/apparmor_parser", "-Kr", str(profile)])

    def test_missing_parser_fails_closed(self):
        with patch.object(deploy.shutil, "which", return_value=None):
            with self.assertRaisesRegex(deploy.DeployError, "apparmor_parser"):
                self.deployer.ensure_libreoffice_apparmor_profile()
        self.deployer.run.assert_not_called()

    def test_missing_abi_tool_fails_closed(self):
        with patch.object(
            deploy.shutil,
            "which",
            side_effect=lambda name: None if name == "aa-features-abi" else f"/usr/bin/{name}",
        ):
            with self.assertRaisesRegex(deploy.DeployError, "aa-features-abi"):
                self.deployer.ensure_libreoffice_apparmor_profile()
        self.deployer.run.assert_not_called()

    def test_disabled_apparmor_fails_closed(self):
        self.profiles.unlink()
        with self.assertRaisesRegex(deploy.DeployError, "AppArmor 未启用"):
            self.deployer.ensure_libreoffice_apparmor_profile()
        self.deployer.run.assert_not_called()

    def test_missing_unix_kernel_feature_fails_closed(self):
        self.unix_feature.write_text("no\n", encoding="utf-8")
        with self.assertRaisesRegex(deploy.DeployError, "Unix socket"):
            self.deployer.ensure_libreoffice_apparmor_profile()
        self.deployer.run.assert_not_called()

    def test_parser_failure_is_deploy_error(self):
        self.deployer.run.side_effect = [
            SimpleNamespace(returncode=0, stdout="", stderr=""),
            deploy.DeployError("parser failed"),
        ]
        with self.assertRaisesRegex(deploy.DeployError, "parser failed"):
            self.deployer.ensure_libreoffice_apparmor_profile()


class ExternalDatabaseTest(unittest.TestCase):
    def setUp(self):
        self.deployer = deploy.Deployer.__new__(deploy.Deployer)
        self.deployer.db_mode = "external"
        self.deployer.compose_ps_id = Mock(side_effect=AssertionError("local postgres accessed"))
        self.deployer._external_pg = Mock(return_value="74|f\n")

    def test_clean_external_database_skips_local_postgres(self):
        self.assertEqual(self.deployer.plan_data(), [])
        self.deployer.apply_data([])
        self.assertTrue(self.deployer.wait_postgres())
        self.assertEqual(self.deployer._db_version(), 74)
        self.deployer.compose_ps_id.assert_not_called()

    def test_dirty_or_missing_external_state_aborts(self):
        for state in ("74|t\n", "", "73|f\n74|f\n"):
            with self.subTest(state=state):
                self.deployer._external_pg.return_value = state
                with self.assertRaises(deploy.DeployError):
                    self.deployer.wait_postgres()

    def test_saved_environment_is_used_as_previous_topology_fallback(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {
            "DEPLOY_PATH": tmp,
            "DEPLOY_ENVIRONMENT": "production",
            "IMAGE_TAG": "new",
            "DB_MODE": "external",
            "DATABASE_URL": (
                "postgresql://forklift:local%26test@pg.internal/forklift_training"
                "?sslmode=verify-full&sslrootcert=/etc/forklift/postgres-ca.crt"
            ),
        }, clear=True):
            (Path(tmp) / ".env").write_text(
                "DB_MODE=docker\nPOSTGRES_IMAGE=postgres:18-alpine\nPG_VOLUME=pgdata-prod\n",
                encoding="utf-8",
            )
            options = deploy._parser().parse_args([])
            instance = deploy.Deployer("deploy", options)
            self.assertEqual(instance.topology.database.mode, "external")
            self.assertEqual(instance.fallback_previous_topology["database_mode"], "docker")
            self.assertEqual(
                instance.fallback_previous_topology["compose_files"],
                [str((Path(tmp) / "deploy" / "docker-compose.prod.yml").resolve())],
            )

    def test_manual_operations_keep_saved_database_mode_and_volume(self):
        with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {"DEPLOY_PATH": tmp}, clear=True):
            dsn = ("postgresql://forklift:local%26test@pg.internal/forklift_training"
                   "?sslmode=verify-full&sslrootcert=/etc/forklift/postgres-ca.crt")
            (Path(tmp) / ".env").write_text(
                f'DB_MODE=external\nDATABASE_URL="{dsn}"\nPG_VOLUME=/srv/ceph/pgdata18\n',
                encoding="utf-8",
            )
            options = deploy._parser().parse_args([])
            instance = deploy.Deployer("rollback", options)
            self.assertEqual(instance.external_db_url, dsn)
            self.assertEqual(instance.external_pg_settings["PGPASSWORD"], "local&test")
            self.assertEqual(instance.pg_volume, "/srv/ceph/pgdata18")
            self.assertIn(str(instance.compose_file.with_name("docker-compose.external-db.yml")), instance._compose())


class EnvDefaultsTest(unittest.TestCase):
    def setUp(self):
        self._saved = dict(os.environ)
        deploy.set_defaults({})

    def tearDown(self):
        os.environ.clear()
        os.environ.update(self._saved)
        deploy.set_defaults({})

    def test_parse_env_defaults_shell_quotes(self):
        got = deploy.parse_env_defaults(
            "# c\nexport FOO='a b'\nexport CN='和润天下'\nexport EMPTY=''\n"
        )
        self.assertEqual(got, {"FOO": "a b", "CN": "和润天下", "EMPTY": ""})

    def test_defaults_never_override_real_environment(self):
        deploy.set_defaults({"PG_VOLUME": "pgdata-prod", "DB_USER": "forklift"})
        os.environ["PG_VOLUME"] = "/srv/ceph/pgdata"
        os.environ.pop("DB_USER", None)
        self.assertEqual(deploy.getenv("PG_VOLUME"), "/srv/ceph/pgdata")
        self.assertEqual(deploy.getenv("DB_USER"), "forklift")
        # 关键：默认值只进内存，不进 os.environ（否则 compose 子进程会用它盖掉 .env）。
        self.assertNotIn("DB_USER", os.environ)
        self.assertEqual(os.environ["PG_VOLUME"], "/srv/ceph/pgdata")

    def test_env_val(self):
        self.assertEqual(deploy.env_val(""), '""')
        self.assertEqual(deploy.env_val("abc"), "abc")
        self.assertEqual(deploy.env_val("a b"), '"a b"')
        self.assertEqual(deploy.env_val("a\nb"), '"a\\nb"')
        self.assertEqual(deploy.env_val('a"b'), '"a\\"b"')
        self.assertEqual(deploy.env_val("a\\b"), '"a\\\\b"')

class DecideServiceTest(unittest.TestCase):
    def state(self, running=True, image="img:a", image_id="sha256:1", config_hash="h1"):
        return deploy.ServiceState(running=running, image=image, image_id=image_id, config_hash=config_hash)

    def test_missing_creates(self):
        d = deploy.decide_service("backend", "img:a", None, "h1")
        self.assertEqual(d.action, "create")

    def test_stopped_starts(self):
        d = deploy.decide_service("backend", "img:a", self.state(running=False), "h1")
        self.assertEqual(d.action, "start")

    def test_unchanged_skips(self):
        d = deploy.decide_service("backend", "img:a", self.state(), "h1", "sha256:1")
        self.assertEqual(d.action, "skip")

    def test_image_change_recreates(self):
        d = deploy.decide_service("backend", "img:b", self.state(), "h1", "sha256:2")
        self.assertEqual(d.action, "recreate")
        self.assertIn("镜像变更", d.reason)

    def test_same_image_id_different_tag_skips(self):
        d = deploy.decide_service("backend", "mirror/img:a", self.state(image="ghcr.io/img:a"),
                                  "h1", "sha256:1")
        self.assertEqual(d.action, "skip")

    def test_same_tag_new_image_id_recreates(self):
        d = deploy.decide_service("backend", "img:a", self.state(image="img:a", image_id="sha256:old"),
                                  "h1", "sha256:new")
        self.assertEqual(d.action, "recreate")
        self.assertIn("镜像内容变更", d.reason)

    def test_config_drift_recreates_app(self):
        d = deploy.decide_service("backend", "img:a", self.state(config_hash="old"), "new", "sha256:1")
        self.assertEqual(d.action, "recreate")
        self.assertIn("配置变更", d.reason)

    def test_data_config_drift_blocks(self):
        d = deploy.decide_service("postgres", "", self.state(config_hash="old"), "new", data=True)
        self.assertEqual(d.action, "blocked")
        d = deploy.decide_service("postgres", "", self.state(config_hash="old"), "new", data=True,
                                  force_data=True)
        self.assertEqual(d.action, "recreate")

    def test_force_does_not_touch_data(self):
        d = deploy.decide_service("postgres", "", self.state(), "h1", data=True, force=True)
        self.assertEqual(d.action, "skip")

    def test_force_recreates_app(self):
        d = deploy.decide_service("backend", "img:a", self.state(), "h1", "sha256:1", force=True)
        self.assertEqual(d.action, "recreate")
        self.assertIn("--force", d.reason)

    def test_plan_order(self):
        # #2109 起 redis 已从部署面退役：数据服务只剩 postgres。
        states = {
            "postgres": self.state(),
            "backend": self.state(image="img:old", image_id="sha256:old"),
            "frontend": self.state(image="img:new", image_id="sha256:new"),
        }
        decisions = deploy.plan_decisions(
            {"backend": "img:new", "frontend": "img:new"},
            states,
            {"postgres": "h1", "backend": "h1", "frontend": "h1"},
            {"backend": "sha256:new", "frontend": "sha256:new"},
        )
        self.assertEqual([d.service for d in decisions], ["postgres", "backend", "frontend"])
        self.assertEqual([d.action for d in decisions], ["skip", "recreate", "skip"])


class ApplyAppTest(unittest.TestCase):
    def test_app_up_does_not_use_compose_wait(self):
        # 2026-10-27 生产前测试环境实测：compose --wait 的 healthcheck 在 backend
        # start_period 内会 30s 超时并返回非零，但容器其实已正常启动。部署脚本不再用
        # --wait，改由 health_check 的 HTTP 轮询判定就绪；这里锁住这个形状。
        d = deploy.Deployer.__new__(deploy.Deployer)
        d.opts = argparse.Namespace(force=False, remove_orphans=False)
        d.applied = []
        d.compose_project_args = []
        d.profiles = []
        d.mode = "deploy"
        d.compose_file = Path("/tmp/compose.yml")
        d.env_file = Path("/tmp/.env")
        d._compose = lambda: ["docker", "compose"]
        calls = []

        def run(cmd, **kwargs):
            calls.append(cmd)
            return SimpleNamespace(returncode=0, stdout="", stderr="")

        d.run = run
        d.apply_app([deploy.Decision("backend", "create", "容器不存在", "img:new")])
        self.assertEqual(len(calls), 1)
        self.assertNotIn("--wait", calls[0])
        self.assertNotIn("--wait-timeout", calls[0])
        # 不能带 --no-deps：depends_on 会让容器标签哈希与 config --hash 永久不同，导致
        # backend/frontend 每次部署都被判「配置变更」重建（2026-10-27 实测）。
        self.assertNotIn("--no-deps", calls[0])
        self.assertEqual(calls[0][-1], "backend")
        self.assertEqual(d.applied, ["backend"])


class CleanupConflictTest(unittest.TestCase):
    def test_short_id_is_normalized_before_managed_check(self):
        # docker ps -aq 是 12 位短 ID，compose ps -q 是 64 位；不归一化会把本项目容器
        # 误判成「另一个 compose 项目」并逐次告警（2026-10-27 生产实测）。
        d = deploy.Deployer.__new__(deploy.Deployer)
        d.compose_project_args = []
        d.profiles = []
        d.mode = "deploy"
        d.compose_file = Path("/tmp/compose.yml")
        d.env_file = Path("/tmp/.env")
        d._compose = lambda: ["docker", "compose"]
        calls = []

        def cp(out="", rc=0):
            return SimpleNamespace(returncode=rc, stdout=out, stderr="")

        def run(cmd, **kwargs):
            calls.append(cmd)
            if cmd == ["docker", "ps", "-a", "--format", "{{.Names}}"]:
                return cp("forklift-backend-prod\n")
            if cmd == ["docker", "compose", "ps", "-a", "-q"]:
                return cp("full-id\n")
            if cmd[:3] == ["docker", "ps", "-aq"]:
                return cp("short-id\n")
            if cmd[:3] == ["docker", "inspect"] and "{{.Id}}" in cmd:
                return cp("full-id\n")
            if "{{json .Config.Labels}}" in cmd:
                return cp('{"com.docker.compose.project":"forklift-training"}')
            return cp()

        d.run = run
        d.cleanup_conflicting_containers()
        self.assertFalse(any("{{json .Config.Labels}}" in c for c in calls),
                         "本项目容器不应进入「另一个 compose 项目」分支")
        self.assertFalse(any(c[:3] == ["docker", "rm", "-f"] for c in calls))


class PureFunctionsTest(unittest.TestCase):
    def test_migration_failure_action(self):
        self.assertEqual(deploy.migration_failure_action(None), "abort")
        self.assertEqual(deploy.migration_failure_action(""), "abort")
        self.assertEqual(deploy.migration_failure_action("0"), "abort")
        self.assertEqual(deploy.migration_failure_action("true"), "abort")
        self.assertEqual(deploy.migration_failure_action("1"), "continue")

    def test_rollback_tag(self):
        self.assertEqual(deploy.rollback_tag("ghcr.io/o/app:sha-old"), "sha-old")
        self.assertEqual(deploy.rollback_tag("registry.local:5000/o/app:v1"), "v1")
        self.assertEqual(deploy.rollback_tag("ghcr.io/o/app"), "")
        self.assertEqual(deploy.rollback_tag("unknown"), "")
        self.assertEqual(deploy.rollback_tag(""), "")

    def test_images_equal(self):
        self.assertTrue(deploy.images_equal("a:b", "a:b"))
        self.assertFalse(deploy.images_equal("a:b", "a:c"))
        self.assertTrue(deploy.images_equal(None, None))

    def test_resolve_image(self):
        deploy.set_defaults({"BACKEND_IMAGE": "forklift-backend:latest"})
        try:
            self.assertEqual(deploy.resolve_image("IMAGE_BACKEND", "BACKEND_IMAGE", "c123"),
                             "forklift-backend:c123")
            os.environ["IMAGE_BACKEND"] = "GHCR.IO/ORG/FL-BACKEND"
            self.assertEqual(deploy.resolve_image("IMAGE_BACKEND", "BACKEND_IMAGE", "c123"),
                             "ghcr.io/org/fl-backend:c123")
        finally:
            os.environ.pop("IMAGE_BACKEND", None)
            deploy.set_defaults({})


class RenderEnvFileTest(unittest.TestCase):
    def test_tls_mode_and_images_are_written(self):
        deploy.set_defaults({
            "DB_USER": "forklift",
            "DOMAIN": "example.com",
            "PG_VOLUME": "pgdata-prod",
            "COMPOSE_PROJECT_NAME": "forklift-training",
        })
        try:
            d = deploy.Deployer.__new__(deploy.Deployer)
            d.db_password = "p@ss word"
            d.backend_ref = "ghcr.io/o/backend:c1"
            d.open_school_ref = "ghcr.io/o/backend:previous"
            d.frontend_ref = "ghcr.io/o/frontend:c2"
            d.libreoffice_ref = "ghcr.io/o/lo:c3"
            out = d.render_env_file()
        finally:
            deploy.set_defaults({})
        self.assertIn("TLS_MODE=auto", out)
        self.assertIn("BACKEND_IMAGE=ghcr.io/o/backend:c1", out)
        self.assertIn("OPEN_SCHOOL_IMAGE=ghcr.io/o/backend:previous", out)
        self.assertIn("DB_PASSWORD=\"p@ss word\"", out)
        self.assertIn("COMPOSE_PROJECT_NAME=forklift-training", out)


class DeploymentRollbackTest(unittest.TestCase):
    def _deployer(self, root):
        d = deploy.Deployer.__new__(deploy.Deployer)
        d.mode = "deploy"
        d.opts = argparse.Namespace(force=False, remove_orphans=False, force_data_services=False)
        d.profiles = []
        d.skip_backup = True
        d.backup_wait_timeout = 1
        d.backup_dir = root / "backups"
        d.backup_error = None
        d.previous_images = {}
        d.fallback_previous_topology = None
        d.release_plan_path = root / "backups" / "release-plan.json"
        d.topology = SimpleNamespace(
            release_id="new",
            database=SimpleNamespace(backup=SimpleNamespace(synchronous=False)),
        )
        d.backend_ref = "b:new"
        for name in (
            "preflight", "login_registry", "ensure_registry_proxy", "write_env_file",
            "_validate_compose", "ensure_libreoffice_apparmor_profile", "cleanup_conflicting_containers", "capture_previous_images",
            "pull_images", "apply_data", "wait_postgres", "fix_dirty_state", "cleanup",
        ):
            setattr(d, name, Mock())
        d.plan_data = Mock(return_value=[])
        d.plan_app = Mock(return_value=[deploy.Decision("backend", "create", "new", "b:new")])
        d.preflight_migration_check = Mock(return_value=True)
        d.migration_needed = Mock(return_value=False)
        d.desired_app_images = Mock(return_value={"backend": "b:new"})
        d.rollback_transaction = Mock()
        return d

    def test_progress_persistence_failure_enters_automatic_rollback(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = self._deployer(Path(tmp))
            plan = deploy.build_release_plan(
                env=SimpleNamespace(get_running_image=lambda service: "unknown"),
                desired_images={"backend": "b:new"},
                migration_needed=False,
            )
            with patch.object(deploy, "create_release_plan", return_value=plan), patch.object(
                deploy, "persist_applied_services", side_effect=deploy.ReleasePlanError("disk full")
            ):
                with self.assertRaisesRegex(deploy.ReleasePlanError, "disk full"):
                    d.deploy()
            d.rollback_transaction.assert_called_once()
            txn = d.rollback_transaction.call_args.args[0]
            self.assertEqual(txn.applied_services, ["backend"])

    def test_first_deployment_rollback_stops_new_services_without_publishing_snapshot(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            d = self._deployer(root)
            del d.rollback_transaction
            plan = replace(
                deploy.build_release_plan(
                    env=SimpleNamespace(get_running_image=lambda service: "unknown"),
                    desired_images={"backend": "b:new"},
                    migration_needed=False,
                ),
                release_id="new",
                target_topology={
                    "schema_version": 1,
                    "release_id": "new",
                    "database_mode": "docker",
                    "postgres_image": "postgres:18-alpine",
                    "pg_volume": "pgdata-prod",
                    "compose_files": ["/opt/forklift/deploy/docker-compose.prod.yml"],
                    "expected_containers": [
                        "forklift-backend-prod", "forklift-frontend-prod",
                        "forklift-open-school-prod", "forklift-pg-prod",
                    ],
                    "migration": {"entrypoint": "docker_run", "command": ["/app/bin/migrate", "up"]},
                    "backup": {"strategy": "docker_exec"},
                    "watchdog": {"strategy": "docker_postgres"},
                },
            )
            env = Mock()
            env.verify_running_image.return_value = True
            txn = deploy.ReleaseTransaction(plan, env)
            txn.execute()
            d.publish_topology_snapshot = Mock()
            with patch.object(deploy, "rollback_plan") as rollback_plan:
                d.rollback_transaction(txn)
            env.stop_service.assert_called_once_with("backend")
            d.publish_topology_snapshot.assert_not_called()
            rollback_plan.assert_not_called()


class _FakeReleaseTransaction:
    """记录 transaction 是否真的被驱动（no-op 路径不得实例化它）。"""

    def __init__(self, plan, env, on_applied=None):
        self.plan = plan
        self.applied_services = []
        self.backup_error = None
        self.executed = False
        self.verified = False

    def execute(self) -> None:
        self.executed = True

    def verify(self) -> None:
        self.verified = True


class NoopReleaseTest(unittest.TestCase):
    """#2958：内容完全未变化的重复发布必须走合法 no-op。

    背景：镜像标签自 #2935 起是内容哈希（c<tree-hash>），只改文档 / 移动端的合并
    会让 testing 用与上一版相同的 release_id 重发；此时 create_release_plan 会生成
    previous_release_id == release_id 并被事务校验拒绝（CD run 46137500367 实测）。
    """

    def _deployer(self, root, data_decisions=(), app_decisions=(), migration_needed=False):
        d = deploy.Deployer.__new__(deploy.Deployer)
        d.mode = "deploy"
        d.opts = argparse.Namespace(force=False, remove_orphans=False, force_data_services=False)
        d.profiles = []
        d.skip_backup = True
        d.backup_wait_timeout = 1
        d.backup_dir = root / "backups"
        d.backup_error = None
        d.previous_images = {}
        d.fallback_previous_topology = None
        d.release_plan_path = root / "backups" / "release-plan.json"
        d.topology = SimpleNamespace(
            release_id="rel",
            database=SimpleNamespace(backup=SimpleNamespace(synchronous=False)),
        )
        d.backend_ref = "b:rel"
        d.desired_app_images = Mock(return_value={"backend": "b:rel"})
        for name in (
            "preflight", "login_registry", "ensure_registry_proxy", "write_env_file",
            "_validate_compose", "ensure_libreoffice_apparmor_profile", "cleanup_conflicting_containers", "capture_previous_images",
            "pull_images", "apply_data", "wait_postgres", "health_check", "cleanup",
            "publish_topology_snapshot", "rollback_transaction",
        ):
            setattr(d, name, Mock())
        d.plan_data = Mock(return_value=list(data_decisions))
        d.plan_app = Mock(return_value=list(app_decisions))
        d.preflight_migration_check = Mock(return_value=True)
        d.migration_needed = Mock(return_value=migration_needed)
        return d

    @staticmethod
    def _skips(*services):
        return [deploy.Decision(name, "skip", "无变化", f"{name}:rel") for name in services]

    def test_fully_skipped_release_finishes_without_release_transaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = self._deployer(
                Path(tmp),
                data_decisions=self._skips("postgres"),
                app_decisions=self._skips("backend", "frontend", "open_school"),
            )
            events = []
            d.health_check.side_effect = lambda: events.append("health_check")
            with patch.object(deploy, "create_release_plan") as create_plan, \
                    patch.object(deploy, "ReleaseTransaction") as transaction, \
                    patch.object(deploy, "log_ok") as log_ok:
                d.deploy()
            create_plan.assert_not_called()
            transaction.assert_not_called()
            d.publish_topology_snapshot.assert_not_called()
            d.cleanup.assert_not_called()
            d.rollback_transaction.assert_not_called()
            self.assertEqual(events, ["health_check"], "no-op 仍要做只读健康检查")
            messages = [call.args[0] for call in log_ok.call_args_list]
            self.assertTrue(any("发布内容未变化，跳过发布事务" in m for m in messages), messages)

    def test_apparmor_profile_is_installed_before_data_services(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = self._deployer(
                Path(tmp),
                data_decisions=self._skips("postgres"),
                app_decisions=self._skips("backend", "frontend", "open_school"),
            )
            events = []
            d.ensure_libreoffice_apparmor_profile.side_effect = lambda: events.append("apparmor")
            d.apply_data.side_effect = lambda _decisions: events.append("data")
            with patch.object(deploy, "create_release_plan"), \
                    patch.object(deploy, "ReleaseTransaction"), \
                    patch.object(deploy, "log_ok"):
                d.deploy()
            self.assertEqual(events[:2], ["apparmor", "data"])

    def test_external_database_without_data_services_is_still_noop(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = self._deployer(
                Path(tmp),
                data_decisions=[],
                app_decisions=self._skips("backend", "frontend", "open_school"),
            )
            with patch.object(deploy, "create_release_plan") as create_plan, \
                    patch.object(deploy, "ReleaseTransaction") as transaction, \
                    patch.object(deploy, "log_ok"):
                d.deploy()
            create_plan.assert_not_called()
            transaction.assert_not_called()

    def test_any_data_or_app_change_still_runs_release_transaction(self):
        cases = {
            "数据服务启动": (
                [deploy.Decision("postgres", "start", "容器未运行")],
                self._skips("backend", "frontend", "open_school"),
            ),
            "数据服务重建": (
                [deploy.Decision("postgres", "recreate", "compose 配置变更")],
                self._skips("backend", "frontend", "open_school"),
            ),
            "应用服务创建": (
                self._skips("postgres"),
                [deploy.Decision("backend", "create", "容器不存在", "b:rel")],
            ),
            "应用服务重建": (
                self._skips("postgres"),
                [deploy.Decision("backend", "recreate", "镜像变更", "b:rel")],
            ),
        }
        for label, (data, app) in cases.items():
            with self.subTest(case=label), tempfile.TemporaryDirectory() as tmp:
                d = self._deployer(Path(tmp), data_decisions=data, app_decisions=app)
                events = []

                class FakeTransaction(_FakeReleaseTransaction):
                    def execute(self):
                        events.append("execute")
                        super().execute()

                    def verify(self):
                        events.append("verify")
                        super().verify()

                d.publish_topology_snapshot.side_effect = lambda: events.append("publish")
                with patch.object(deploy, "create_release_plan", return_value=object()) as create_plan, \
                        patch.object(deploy, "ReleaseTransaction", FakeTransaction), \
                        patch.object(deploy, "log_ok"):
                    d.deploy()
                create_plan.assert_called_once()
                self.assertEqual(events, ["execute", "verify", "publish"], label)

    def test_migration_needed_still_runs_release_transaction(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = self._deployer(
                Path(tmp),
                data_decisions=self._skips("postgres"),
                app_decisions=self._skips("backend", "frontend", "open_school"),
                migration_needed=True,
            )
            with patch.object(deploy, "create_release_plan", return_value=object()) as create_plan, \
                    patch.object(deploy, "ReleaseTransaction", _FakeReleaseTransaction), \
                    patch.object(deploy, "log_ok"):
                d.deploy()
            create_plan.assert_called_once()
            self.assertTrue(create_plan.call_args.kwargs["migration_needed"])


class ReleaseContentUnchangedTest(unittest.TestCase):
    """no-op 判据本身：只认「全 skip 且不需要迁移」。"""

    def test_only_all_skip_without_migration_is_unchanged(self):
        postgres = deploy.Decision("postgres", "skip", "无变化")
        backend = deploy.Decision("backend", "skip", "无变化", "b:rel")
        self.assertTrue(deploy.release_content_unchanged([postgres], [backend], False))
        # 外部数据库模式没有数据服务：空列表等价于全 skip。
        self.assertTrue(deploy.release_content_unchanged([], [backend], False))

    def test_any_change_or_migration_keeps_transaction_path(self):
        postgres = deploy.Decision("postgres", "skip", "无变化")
        backend = deploy.Decision("backend", "skip", "无变化", "b:rel")
        for data in (
            [deploy.Decision("postgres", "start", "容器未运行")],
            [deploy.Decision("postgres", "create", "容器不存在")],
            [deploy.Decision("postgres", "recreate", "compose 配置变更")],
        ):
            with self.subTest(data=data):
                self.assertFalse(deploy.release_content_unchanged(data, [backend], False))
        for action in ("start", "create", "recreate", "blocked"):
            with self.subTest(action=action):
                change = deploy.Decision("backend", action, "变化", "b:rel")
                self.assertFalse(deploy.release_content_unchanged([postgres], [change], False))
        self.assertFalse(deploy.release_content_unchanged([postgres], [backend], True))


class ForceDataServicesEnvTest(unittest.TestCase):
    """FORCE_DATA_SERVICES 的取值判据（CD 只给 testing 置 true）。

    它等价于 --force-data-services，而那道闸门保护的是**生产数据**：
    生产一旦被误开，配置漂移就会被静默重建。所以取值面锁死在这几个真值上，
    默认（空串 / 其他任何值）一律 False。
    """

    def test_truthy_values(self):
        for value in ("1", "true", "TRUE", "True", "yes", " Yes "):
            self.assertTrue(deploy.force_data_services_from_env(value), value)

    def test_falsy_values(self):
        for value in ("", " ", "0", "false", "no", "testing", "production"):
            self.assertFalse(deploy.force_data_services_from_env(value), repr(value))


if __name__ == "__main__":
    unittest.main()
