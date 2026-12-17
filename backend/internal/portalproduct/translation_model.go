package portalproduct

import (
	"context"
	"encoding/json"
	"errors"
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

func translationSchema(input map[string]string) (string, error) {
	properties := make(map[string]map[string]string)
	var required []string
	for _, field := range translationFieldLimits {
		if input[field.key] != "" {
			properties[field.key] = map[string]string{"type": "string"}
			required = append(required, field.key)
		}
	}
	data, err := json.Marshal(map[string]any{"type": "object", "properties": properties, "required": required, "additionalProperties": false})
	return string(data), err
}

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
	return translationJob{}.missing(draft)
}

func (job translationJob) missing(draft Fields) map[string]string {
	input := make(map[string]string)
	for _, field := range translationFields(&draft) {
		source, target := strings.TrimSpace(field.source), strings.TrimSpace(*field.target)
		approved := (job.Status == translationQueued || job.Status == translationRunning) && job.Targets[replacementKey(field.key)]
		if source != "" && (target == "" || (job.Generated[field.key] || approved) && wrongLanguage(field.key, source, target)) {
			input[field.key] = source
		}
	}
	return input
}

func (job *translationJob) mergeTranslations(draft *Fields, input, output map[string]string) bool {
	changed := false
	missing := job.missing(*draft)
	for _, field := range translationFields(draft) {
		value := output[field.key]
		if value != "" && input[field.key] != "" && missing[field.key] == input[field.key] {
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

var russianLetter = regexp.MustCompile(`[А-Яа-яЁё]`)
var latinLetter = regexp.MustCompile(`[A-Za-z]`)
var errInvalidTranslation = errors.New("翻译字段的语言、长度或数字无效")

var modelNotation = strings.NewReplacer(
	"杭叉", "hangcha", "合力", "heli", "新柴", "xinchai", "新昌", "xinchang", "林德", "linde",
	"丰田", "toyota", "小松", "komatsu", "洋马", "yanmar", "道依茨", "deutz", "雷翼", "leiyi",
	"千瓦", "kw", "瓦", "w", "伏特", "v", "伏", "v", "毫安时", "mah", "安时", "ah", "安", "a",
	"毫米", "mm", "厘米", "cm", "米", "m", "千克", "kg", "公斤", "kg", "吨", "t", "赫兹", "hz",
)

func neutralModel(source, value string) bool {
	expected := modelNotation.Replace(source)
	return !containsHan(expected) && strings.EqualFold(strings.Join(strings.Fields(expected), ""), strings.Join(strings.Fields(value), ""))
}

func wrongLanguage(key, source, value string) bool {
	if containsHan(value) {
		return true
	}
	if strings.HasPrefix(key, "model_") && neutralModel(source, value) {
		return false
	}
	if strings.HasSuffix(key, "_ru") {
		return containsHan(source) && !russianLetter.MatchString(value)
	}
	return russianLetter.MatchString(value) || containsHan(source) && !latinLetter.MatchString(value)
}

func translateProduct(ctx context.Context, model translationModel, input map[string]string) (map[string]string, error) {
	responseSchema, err := translationSchema(input)
	if err != nil {
		return nil, err
	}
	payload, err := json.Marshal(input)
	if err != nil {
		return nil, err
	}
	raw, err := model.CompleteStructured(ctx, aiassistant.FeaturePortalProductTranslate, []*schema.Message{
		schema.SystemMessage(aiassistant.PortalProductTranslationPrompt), schema.UserMessage(string(payload)),
	}, responseSchema, aiassistant.StructuredCompleteOptions{
		Timeout: translationTimeout, CompleteOptions: aiassistant.CompleteOptions{MaxTokens: 6144},
	})
	if err != nil {
		return nil, err
	}
	var values map[string]json.RawMessage
	if err := json.Unmarshal([]byte(raw), &values); err != nil {
		return nil, err
	}
	output := make(map[string]string)
	for _, field := range translationFieldLimits {
		source := input[field.key]
		if source == "" {
			continue
		}
		var value string
		if json.Unmarshal(values[field.key], &value) != nil {
			continue
		}
		value = strings.TrimSpace(value)
		if value == "" || wrongLanguage(field.key, source, value) || utf8.RuneCountInString(value) > field.limit || !slices.Equal(translationNumbers(source), translationNumbers(value)) {
			continue
		}
		output[field.key] = value
	}
	if len(output) != len(input) {
		return output, errInvalidTranslation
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
