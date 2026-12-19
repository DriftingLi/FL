package portalproduct

import (
	"crypto/sha256"
	"encoding/hex"
	"strings"
)

// acceptedDigest 把人工确认绑定到「被确认的原文 + 译文」：任一侧改动后摘要失配，校验重新生效。
func acceptedDigest(source, value string) string {
	sum := sha256.Sum256([]byte(strings.TrimSpace(source) + "\x00" + strings.TrimSpace(value)))
	return hex.EncodeToString(sum[:])
}

func acceptedField(accepted map[string]string, key, source, value string) bool {
	if len(accepted) == 0 {
		return false
	}
	digest := accepted[key]
	return digest != "" && digest == acceptedDigest(source, value)
}

// acceptField 记录该字段的人工确认，并清掉上一次同字段遗留的校验报错。
func (job *translationJob) acceptField(key, source, value string) {
	if job.Accepted == nil {
		job.Accepted = map[string]string{}
	}
	job.Accepted[key] = acceptedDigest(source, value)
	for target := range job.Targets {
		if strings.HasPrefix(target, "error:"+key+":") {
			delete(job.Targets, target)
		}
	}
}

func (job *translationJob) accept(field translationField) {
	job.acceptField(field.key, field.source, *field.target)
}

// confirmableReason 只有「判断型」提示可人工确认；硬错误（中文残留、缺译、长度、语言、重复）只能改译或重译。
func confirmableReason(reason string) bool {
	switch reason {
	case "brand", "mixed", "pinyin", "parameters", "format", "review":
		return true
	default:
		return false
	}
}
