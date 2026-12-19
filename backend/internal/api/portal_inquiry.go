package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"regexp"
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

const portalInquiryRecipient = "hrwai001@heruntianxia.cn"

var (
	portalInquiryEmail           = regexp.MustCompile(`(?i)^[a-z0-9!#$%&'*+=?^_\x2f\x60{|}~-]+(?:\.[a-z0-9!#$%&'*+=?^_\x2f\x60{|}~-]+)*@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)
	portalInquiryPhone           = regexp.MustCompile(`^\+?(?:\([0-9]+\)|[0-9])(?:[ .-]?(?:[0-9]|\([0-9]+\)))*$`)
	portalInquiryPhoneSeparators = strings.NewReplacer("+", "", " ", "", ".", "", "-", "", "(", "", ")", "")
)

type portalInquiryInput struct {
	SourceType string `json:"source_type"`
	SourceCode string `json:"source_code"`
	Locale     string `json:"locale"`
	Name       string `json:"name"`
	Contact    string `json:"contact"`
	Message    string `json:"message"`
	Country    string `json:"country"`
	Industry   string `json:"industry"`
}

func validPortalInquiryContact(contact string) bool {
	if portalInquiryEmail.MatchString(contact) {
		return true
	}
	digits := portalInquiryPhoneSeparators.Replace(contact)
	return portalInquiryPhone.MatchString(contact) && len(digits) >= 7 && len(digits) <= 15 &&
		(!strings.HasPrefix(contact, "+") || !strings.HasPrefix(digits, "0"))
}

func registerPortalInquiry(api *gin.RouterGroup, mailer core.MailSender, logger *zap.Logger, resolve ...func(context.Context, string, string, string) string) {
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
		input.Country = strings.TrimSpace(input.Country)
		input.Industry = strings.TrimSpace(input.Industry)
		if input.Name == "" || utf8.RuneCountInString(input.Name) > 80 ||
			input.Message == "" || utf8.RuneCountInString(input.Message) > 2000 {
			response.BadRequest(c, "请填写称呼和需求，并检查长度")
			return
		}
		if utf8.RuneCountInString(input.Contact) > 160 || !validPortalInquiryContact(input.Contact) {
			response.BadRequest(c, "请输入有效的电子邮箱、WhatsApp 号码或手机号")
			return
		}
		if utf8.RuneCountInString(input.Country) > 80 || utf8.RuneCountInString(input.Industry) > 120 {
			response.BadRequest(c, "国家或行业名称过长")
			return
		}
		if !allowIP(middleware.ClientIP(c)) || !overall.Allow() {
			c.Header("Retry-After", "60")
			response.TooManyRequests(c, "提交过于频繁，请稍后再试")
			return
		}

		message := fmt.Sprintf("称呼：%s\n联系方式：%s\n", input.Name, input.Contact)
		if len(resolve) > 0 && input.SourceCode != "" {
			message += resolve[0](c.Request.Context(), input.SourceType, input.SourceCode, input.Locale)
		}
		if input.Country != "" {
			message += "国家：" + input.Country + "\n"
		}
		if input.Industry != "" {
			message += "行业：" + input.Industry + "\n"
		}
		message += "\n需求：\n" + input.Message
		if err := mailer.Send(portalInquiryRecipient, "官网咨询", message); err != nil {
			response.BadGatewayWithCause(c, "咨询发送失败", err)
			return
		}
		response.Success(c, gin.H{"sent": true})
	})
}
