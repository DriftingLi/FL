package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
	"golang.org/x/time/rate"

	"forklift-training/internal/core"
	"forklift-training/internal/middleware"
	"forklift-training/pkg/response"
)

const portalInquiryRecipient = "HRWAI001@aidataexp.com"

type portalInquiryInput struct {
	Name    string `json:"name"`
	Contact string `json:"contact"`
	Message string `json:"message"`
}

func registerPortalInquiry(api *gin.RouterGroup, mailer core.MailSender, logger *zap.Logger) {
	allowIP := middleware.NewIPRateLimiter(float64(rate.Every(time.Minute)), 3, logger)
	overall := rate.NewLimiter(rate.Every(10*time.Second), 10)
	api.POST("/portal/inquiries", func(c *gin.Context) {
		c.Header("Cache-Control", "no-store")
		if mailer == nil {
			c.JSON(http.StatusServiceUnavailable, response.R{Code: http.StatusServiceUnavailable, Message: "咨询暂不可用"})
			return
		}

		if c.ContentType() != "application/json" {
			response.BadRequest(c, "请提交 JSON 格式的咨询")
			return
		}

		body, err := io.ReadAll(http.MaxBytesReader(c.Writer, c.Request.Body, 16<<10))
		if err != nil {
			var tooLarge *http.MaxBytesError
			if errors.As(err, &tooLarge) {
				c.JSON(http.StatusRequestEntityTooLarge, response.R{Code: http.StatusRequestEntityTooLarge, Message: "咨询内容过长"})
				return
			}
			response.BadRequest(c, "无法读取咨询内容")
			return
		}
		var input portalInquiryInput
		if !utf8.Valid(body) || json.Unmarshal(body, &input) != nil {
			response.BadRequest(c, "咨询格式不正确")
			return
		}

		input.Name = strings.TrimSpace(input.Name)
		input.Contact = strings.TrimSpace(input.Contact)
		input.Message = strings.TrimSpace(input.Message)
		if input.Name == "" || utf8.RuneCountInString(input.Name) > 80 ||
			input.Contact == "" || utf8.RuneCountInString(input.Contact) > 160 ||
			input.Message == "" || utf8.RuneCountInString(input.Message) > 2000 {
			response.BadRequest(c, "请填写称呼、联系方式和需求，并检查长度")
			return
		}
		if !allowIP(middleware.ClientIP(c)) || !overall.Allow() {
			c.Header("Retry-After", "60")
			response.TooManyRequests(c, "提交过于频繁，请稍后再试")
			return
		}

		message := fmt.Sprintf("称呼：%s\n联系方式：%s\n\n需求：\n%s", input.Name, input.Contact, input.Message)
		if err := mailer.Send(portalInquiryRecipient, "官网咨询", message); err != nil {
			response.BadGatewayWithCause(c, "咨询发送失败", err)
			return
		}
		response.Success(c, gin.H{"sent": true})
	})
}
