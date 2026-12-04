package valuation

import (
	"context"
	"slices"
	"strings"
)

func (s *ConversationService) matchSuggestionVehicleType(ctx context.Context, draft *ValuationDraft, proposed DraftField) (DraftField, error) {
	brand, brandKnown := draftStringValue(draft, "brand")
	vehicleType, _ := proposed.Value.(string)
	var powerType PowerType
	switch strings.TrimSuffix(vehicleType, "叉车") {
	case "柴油", "内燃":
		powerType = PowerTypeCombustion
	case "电动":
		powerType = PowerTypeElectric
	default:
		return proposed, nil
	}
	dictionary, ok := s.suggestionCascadeDictionary()
	if !brandKnown || !ok {
		return proposed, nil
	}
	rows, err := dictionary.ListVehicleTypesByBrand(ctx, brand)
	if err != nil {
		return proposed, err
	}
	for _, row := range rows {
		if row.Name == vehicleType {
			return proposed, nil
		}
	}
	tonnage, tonnageKnown := draftNumberValue(draft, "tonnage")
	var candidates []DraftCandidate
	for _, row := range rows {
		if row.PowerType != string(powerType) {
			continue
		}
		if tonnageKnown {
			options, err := dictionary.ListTonnagesByCascade(ctx, brand, row.Name, "")
			if err != nil {
				return proposed, err
			}
			if !slices.ContainsFunc(options, func(option Tonnage) bool { return option.Value == tonnage }) {
				continue
			}
		}
		candidates = append(candidates, DraftCandidate{
			ID: suggestionOptionKey("vehicle_type", row.Name), Label: row.Name, Value: row.Name,
			Source: "dictionary", Evidence: proposed.Evidence,
		})
	}
	switch len(candidates) {
	case 0:
		return proposed, nil
	case 1:
		proposed.Value = candidates[0].Value
		return proposed, nil
	default:
		proposed.State = DraftFieldCandidate
		proposed.Value = nil
		proposed.Candidates = candidates
		return proposed, nil
	}
}
