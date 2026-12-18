package portalshowcase

import (
	"forklift-training/internal/portalproduct"
	"gorm.io/gorm"
	"time"
)

type Service struct {
	db       *gorm.DB
	products *portalproduct.Service
	root     string
	chunks   sessions
}

func New(db *gorm.DB, p *portalproduct.Service, root string) *Service {
	if root == "" {
		root = "private-showcase"
	}
	s := &Service{db: db, products: p, root: root}
	s.initStore()
	return s
}

type Block struct {
	ID     string   `json:"id"`
	Type   string   `json:"type"`
	Layout string   `json:"layout,omitempty"`
	Media  []string `json:"media"`
}
type Copy struct {
	Title       string `json:"title"`
	Summary     string `json:"summary"`
	SEO         string `json:"seo"`
	Description string `json:"description"`
}
type Text struct {
	Caption string                      `json:"caption"`
	Doc     *portalproduct.RichDocument `json:"doc,omitempty" extensions:"x-optional"`
}
type Language struct {
	Copy
	Blocks    map[string]Text   `json:"blocks"`
	Overrides map[string]string `json:"overrides"`
}
type Content struct {
	Slug       string              `json:"slug"`
	Type       string              `json:"type"`
	Country    string              `json:"country"`
	Date       string              `json:"date"`
	Quantity   string              `json:"quantity"`
	Cover      string              `json:"cover"`
	Banner     string              `json:"banner"`
	Gallery    []string            `json:"gallery"`
	Products   []string            `json:"products"`
	Categories []string            `json:"categories"`
	Industries []string            `json:"industries"`
	Related    []string            `json:"related"`
	Featured   bool                `json:"featured"`
	Rank       int                 `json:"rank"`
	Blocks     []Block             `json:"blocks"`
	Languages  map[string]Language `json:"languages"`
}
type Entry struct {
	Code        string            `json:"code" gorm:"primaryKey"`
	Kind        string            `json:"kind"`
	Draft       Content           `json:"draft" gorm:"serializer:json;type:jsonb"`
	Live        *Content          `json:"live" extensions:"x-nullable" gorm:"serializer:json;type:jsonb"`
	PublishedAt *time.Time        `json:"publishedAt" extensions:"x-nullable"`
	Version     int               `json:"version"`
	Verified    bool              `json:"verified"`
	Notes       string            `json:"notes"`
	Status      map[string]string `json:"status" gorm:"serializer:json;type:jsonb"`
	UpdatedAt   time.Time         `json:"updatedAt"`
}

func (Entry) TableName() string { return "portal_showcases" }

type Relation struct{ Code, Kind, Target string }

func (Relation) TableName() string { return "portal_showcase_relations" }

type Industry struct {
	ID      string            `json:"id" gorm:"primaryKey"`
	Names   map[string]string `json:"names" gorm:"serializer:json;type:jsonb"`
	Icon    string            `json:"icon"`
	Cover   string            `json:"cover"`
	Rank    int               `json:"rank"`
	Enabled bool              `json:"enabled"`
	Version int               `json:"version"`
}

func (Industry) TableName() string { return "portal_industries" }

type Asset struct {
	ID        string    `json:"id" gorm:"primaryKey"`
	Name      string    `json:"name"`
	Original  string    `json:"original"`
	Video     bool      `json:"video"`
	Bytes     int64     `json:"bytes"`
	Width     int       `json:"width"`
	Height    int       `json:"height"`
	Duration  float64   `json:"duration"`
	Codec     string    `json:"codec"`
	State     string    `json:"state"`
	Auth      string    `json:"auth"`
	Notes     string    `json:"notes"`
	Source    string    `json:"source"`
	Tags      string    `json:"tags"`
	Taken     string    `json:"taken"`
	Uploader  string    `json:"uploader"`
	Audio     bool      `json:"audio"`
	Subtitle  bool      `json:"subtitle"`
	Poster    float64   `json:"poster"`
	Focus     int       `json:"focus"`
	Version   int       `json:"version"`
	CreatedAt time.Time `json:"createdAt"`
	Refs      []string  `json:"refs" gorm:"-"`
}

func (Asset) TableName() string { return "portal_media" }

type Job struct {
	ID       string `gorm:"primaryKey"`
	Until    time.Time
	Attempts int
	Lease    string
}

func (Job) TableName() string { return "portal_media_jobs" }

type Translation struct {
	Job   `gorm:"embedded"`
	Code  string
	Field string
}

func (Translation) TableName() string { return "portal_showcase_translation_jobs" }

type Variant struct {
	ID   string `gorm:"primaryKey"`
	Name string `gorm:"primaryKey"`
	Path string
}

func (Variant) TableName() string { return "portal_media_variants" }

type Change struct {
	Code    string `json:"code"`
	Version int    `json:"version"`
}
type Action struct {
	Change
	Items    []Change `json:"items"`
	Publish  bool     `json:"publish"`
	Confirm  bool     `json:"confirm"`
	Field    string   `json:"field"`
	Verified bool     `json:"verified"`
}
