# ===== LibreOffice Sidecar 服务 =====
# 提供两类 HTTP API：
#   1. PPT → PDF → WebP 转换（/convert）
#   2. 任意图片 → WebP 压缩（/convert-image）
# 与 backend 不再共享 volume，全部通过 HTTP multipart 收发
# 镜像大小约 500MB(LibreOffice + poppler-utils + fonts + python + Pillow)

FROM python:3.15-alpine

# 安装 LibreOffice + poppler-utils + 中日韩字体
# Pillow 13.0.0 在 alpine 上仍提供 musllinux wheel（pillow-13.0.0-cp312-cp312-musllinux_1_2_x86_64.whl，
# 已对本仓的 python:3.12-alpine 实测 pip 直装成功），无需额外编译依赖；13.x 起不再支持 Python 3.10，本镜像 3.12 不受影响
RUN apk add --no-cache \
        libreoffice \
        poppler-utils \
        font-noto-cjk && \
    cp /usr/share/zoneinfo/Asia/Shanghai /etc/localtime && \
    echo "Asia/Shanghai" > /etc/timezone

WORKDIR /app

COPY requirements.txt .
# pip 源：默认官方 PyPI——GitHub Actions 海外 runner 直连官方源最快，
# 之前写死清华镜像导致海外 CI 反复 ReadTimeout 构建失败；
# 国内构建可用 --build-arg PIP_INDEX_URL=https://pypi.tuna.tsinghua.edu.cn/simple 覆盖
ARG PIP_INDEX_URL=https://pypi.org/simple
RUN pip install --no-cache-dir -r requirements.txt -i ${PIP_INDEX_URL}

COPY app.py docx_blocks.py ./
RUN python -c "import app"

# 创建非 root 用户 + LibreOffice 所需的家目录（~/.config 用于 LibreOffice 配置缓存）
# gunicorn 监听 8000(>1024)，非 root 可绑定
RUN adduser -D -s /bin/sh -h /home/app app && \
    mkdir -p /home/app/.config && \
    chown -R app:app /app /home/app

EXPOSE 8000

USER app

# 健康检查（用 IPv4 回环：busybox wget 解析 localhost 可能优先 ::1，
# 而 gunicorn 仅监听 IPv4，导致误报 unhealthy）
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD wget -qO- http://127.0.0.1:8000/health || exit 1

# 用 gunicorn 启动(单进程,LibreOffice 不支持并发)
CMD ["gunicorn", "--bind", "0.0.0.0:8000", "--workers", "1", "--timeout", "180", "app:app"]
