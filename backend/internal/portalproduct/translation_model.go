package portalproduct

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net"
	"net/http"
	"regexp"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/cloudwego/eino/schema"
	openai "github.com/meguminnnnnnnnn/go-openai"

	"forklift-training/internal/aiassistant"
)

type translationModel interface {
	CompleteStructured(context.Context, string, []*schema.Message, string, aiassistant.StructuredCompleteOptions) (string, error)
}

const translationSchema = `{
  "type":"object",
  "properties":{
    "name_en":{"type":"string"}, "name_ru":{"type":"string"},
    "description_en":{"type":"string"}, "description_ru":{"type":"string"},
    "model_en":{"type":"string"}, "model_ru":{"type":"string"}
  },
  "required":["name_en","name_ru","description_en","description_ru","model_en","model_ru"],
  "additionalProperties":false
}`

type translationField struct {
	key    string
	source string
	target *string
	limit  int
}

// 纯字母数字的型号编码（如 CPD25）送去翻译会被改写，只翻译含汉字的型号。
var hanPattern = regexp.MustCompile(`[\p{Han}]`)

func containsHan(value string) bool { return hanPattern.MatchString(value) }

// translationFieldLimits 校验用的全量字段表：与草稿内容无关，
// 未请求的字段只做剔除，避免「型号未请求时模型仍返回 model_*」被误判成未知字段。
var translationFieldLimits = []translationField{
	{key: "name_en", limit: 160},
	{key: "name_ru", limit: 160},
	{key: "description_en", limit: 2000},
	{key: "description_ru", limit: 2000},
	{key: "model_en", limit: 100},
	{key: "model_ru", limit: 100},
}

func translationFields(draft *Fields) []translationField {
	fields := []translationField{
		{"name_en", draft.NameZH, &draft.NameEN, 160},
		{"name_ru", draft.NameZH, &draft.NameRU, 160},
		{"description_en", draft.Description, &draft.DescriptionEN, 2000},
		{"description_ru", draft.Description, &draft.DescriptionRU, 2000},
	}
	model := draft.Model
	if !containsHan(model) {
		model = ""
	}

	fields = append(fields,
		translationField{"model_en", model, &draft.ModelEN, 100},
		translationField{"model_ru", model, &draft.ModelRU, 100})
	return fields
}

func translationInput(draft Fields) map[string]string {
	input := make(map[string]string)
	for _, field := range translationFields(&draft) {
		if source := strings.TrimSpace(field.source); source != "" && strings.TrimSpace(*field.target) == "" {
			input[field.key] = source
		}
	}
	return input
}

func (job *translationJob) mergeTranslations(draft *Fields, input, output map[string]string) bool {
	changed := false
	for _, field := range translationFields(draft) {
		value := output[field.key]
		if value != "" && input[field.key] != "" && strings.TrimSpace(*field.target) == "" && strings.TrimSpace(field.source) == input[field.key] {
			*field.target = value
			if job.Generated == nil {
				job.Generated = make(map[string]bool)
			}
			job.Generated[field.key] = true
			changed = true
		}
	}
	return changed
}

func translateProduct(ctx context.Context, model translationModel, input map[string]string) (map[string]string, error) {
	payload, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	raw, err := model.CompleteStructured(ctx, aiassistant.FeaturePortalProductTranslate, []*schema.Message{
		schema.SystemMessage(aiassistant.PortalProductTranslationPrompt), schema.UserMessage(string(payload)),
	}, translationSchema, aiassistant.StructuredCompleteOptions{
		Timeout: translationTimeout, CompleteOptions: aiassistant.CompleteOptions{MaxTokens: 6144},
	})
	if err != nil {
		return nil, err
	}
	var output map[string]string
	if err := json.Unmarshal([]byte(raw), &output); err != nil {
		return nil, err
	}
	fields := translationFieldLimits
	for key := range output {
		if !slices.ContainsFunc(fields, func(field translationField) bool { return field.key == key }) {
			return nil, errors.New("翻译输出包含未知字段")
		}
	}
	for _, field := range fields {
		source := input[field.key]
		if source == "" {
			delete(output, field.key)
			continue
		}
		value := strings.TrimSpace(output[field.key])
		if value == "" || utf8.RuneCountInString(value) > field.limit || !slices.Equal(translationNumbers(source), translationNumbers(value)) {
			return nil, fmt.Errorf("翻译字段 %s 的内容无效", field.key)
		}
		output[field.key] = value
	}
	return output, nil
}

var translationNumberPattern = regexp.MustCompile(`[0-9]+(?:[.,][0-9]+)*`)

func translationNumbers(value string) []string {
	numbers := translationNumberPattern.FindAllString(value, -1)
	for i, number := range numbers {
		numbers[i] = strings.ReplaceAll(number, ",", ".")
	}
	slices.Sort(numbers)
	return numbers
}

func translationFailure(err error) string {
	if errors.Is(err, aiassistant.ErrFeatureModelUnbound) {
		return "model_unbound"
	}
	var apiErr *openai.APIError
	var requestErr *openai.RequestError
	var networkErr net.Error
	switch {
	case errors.As(err, &apiErr):
		return translationHTTPFailure(apiErr.HTTPStatusCode)
	case errors.As(err, &requestErr):
		return translationHTTPFailure(requestErr.HTTPStatusCode)
	case errors.Is(err, context.DeadlineExceeded), errors.Is(err, aiassistant.ErrEmptyModelOutput), errors.As(err, &networkErr):
		return "retryable"
	default:
		return "invalid_output"
	}
}

func translationHTTPFailure(status int) string {
	switch {
	case status == http.StatusUnauthorized || status == http.StatusForbidden ||
		status == http.StatusPaymentRequired || status == http.StatusBadRequest || status == http.StatusNotFound:
		return "model_configuration"
	case status == http.StatusTooManyRequests || status == http.StatusRequestTimeout || status >= 500:
		return "retryable"
	default:
		return "invalid_output"
	}
}
