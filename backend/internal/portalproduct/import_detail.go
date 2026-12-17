package portalproduct

import (
	"archive/zip"
	"context"
	"strings"
)

type archiveRowError struct{ RowIssue }

func (issue *archiveRowError) Error() string { return issue.Message }

func splitFilenames(cell string) []string {
	return strings.FieldsFunc(cell, func(char rune) bool {
		return strings.ContainsRune(";；\r\n", char)
	})
}

func archiveIssue(rows [][]string, name, reason string) error {
	for index, row := range rows {
		for column, cell := range row {
			var label string
			switch {
			case column == 3 || column == 13 || column == 14:
				label = columnsWithCode[column]
			case column >= len(columnsWithCode) && column < len(columnsWithCode)+len(detailColumns):
				label = detailColumns[column-len(columnsWithCode)]
			default:
				continue
			}
			for _, raw := range splitFilenames(cell) {
				if strings.TrimSpace(raw) == name {
					return &archiveRowError{RowIssue{Row: index + 2, Message: label + "：" + reason + "：" + name}}
				}
			}
		}
	}
	return InputError(reason + "：" + name)
}

func resolvePhoto(ctx context.Context, name, label string, files map[string]*zip.File, images map[string]pendingMedia) (string, error) {
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if image, ok := images[name]; ok {
		return image.ID, nil
	}
	file := files[name]
	if file == nil {
		return "", InputError("ZIP 中找不到" + label + "：" + name)
	}
	image, err := archiveMedia(ctx, file)
	if err != nil {
		return "", InputError(label + " " + name + "：" + err.Error())
	}
	images[name] = image
	return image.ID, nil
}

func importDetails(ctx context.Context, fields *Fields, cells []string, files map[string]*zip.File, images map[string]pendingMedia) error {
	for index, cell := range cells {
		names := splitFilenames(cell)
		label := detailColumns[index]
		seen := make(map[string]bool)
		var ids []string
		for _, raw := range names {
			name := strings.TrimSpace(raw)
			if name == "" {
				continue
			}
			if seen[name] {
				return InputError(label + "重复：" + name)
			}
			if len(ids) >= maxDetailImages {
				return InputError(label + "超过 20 张：" + name)
			}
			id, err := resolvePhoto(ctx, name, label, files, images)
			if err != nil {
				return err
			}
			seen[name] = true
			ids = append(ids, id)
		}
		if len(ids) > 0 {
			if fields.DetailImages == nil {
				fields.DetailImages = map[string][]string{}
			}
			fields.DetailImages[detailKeys[index]] = ids
		}
	}
	return nil
}
