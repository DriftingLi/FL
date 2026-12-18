package portalshowcase

import (
	"errors"
	"fmt"
	"forklift-training/internal/authz"
	"forklift-training/internal/middleware"
	"forklift-training/internal/security"
	"forklift-training/pkg/response"
	"github.com/gin-gonic/gin"
	"go.uber.org/zap"
	"net/http"
	"strconv"
	"strings"
	"time"
)

type handler struct {
	s   *Service
	log *zap.Logger
}
type Stats struct {
	Total     int `json:"total"`
	Published int `json:"published"`
	Pending   int `json:"pending"`
}

func RegisterRoutes(api *gin.RouterGroup, session *security.Session, s *Service, log *zap.Logger) {
	h := handler{s, log}
	admin := api.Group("/admin", middleware.JWTAuth(session), middleware.CapabilityRequired(authz.CapPortalProduct))
	api.GET("/portal/solutions", h.solutions)
	api.GET("/portal/solutions/:slug", h.solution)
	api.GET("/portal/cases", h.cases)
	api.GET("/portal/cases/:slug", h.caseDetail)
	api.GET("/portal/industries", h.industries)
	api.GET("/portal/case-filters", h.filters)
	api.GET("/portal/showcase-featured", h.featured)
	api.GET("/portal/products/:code/related", h.related)
	api.GET("/portal/media/:id/:variant", h.publicMedia)
	admin.GET("/portal-showcases", h.list)
	admin.GET("/portal-showcases/stats", h.stats)
	admin.GET("/portal-showcases/:code", h.read)
	admin.POST("/portal-showcases", h.save)
	admin.PUT("/portal-showcases/publication", h.publish)
	admin.POST("/portal-showcases/:code/translation", h.translate)
	admin.POST("/portal-showcases/:code/translation/review", h.review)
	admin.PUT("/portal-showcases/:code/verification", h.verify)
	admin.GET("/portal-industries", h.industryList)
	admin.POST("/portal-industries", h.industrySave)
	admin.GET("/portal-media", h.mediaList)
	admin.POST("/portal-media", h.upload)
	admin.GET("/portal-media/:id", h.metadata)
	admin.GET("/portal-media/:id/:variant", h.privateMedia)
	admin.PUT("/portal-media/:id", h.update)
	admin.POST("/portal-media/:id/retry", h.retry)
	admin.POST("/portal-media/:id/poster", h.poster)
	admin.PUT("/portal-media/:id/authorization", h.authorize)
	admin.DELETE("/portal-media/:id", h.remove)
}
func (h handler) serve(c *gin.Context, path string) {
	ctx := c.Request.Context()
	s := h.s
	id := c.Param("id")
	code := c.Param("code")
	op := path[strings.LastIndex(path, "/")+1:]
	c.Header("Cache-Control", "private, no-store")
	if name := c.Param("variant"); name != "" {
		f, err := s.file(ctx, id, name, strings.HasPrefix(path, "/admin"))
		if err != nil {
			c.Status(404)
			return
		}
		defer f.Close()
		c.Header("X-Content-Type-Options", "nosniff")
		if name == "original" {
			c.Header("Content-Disposition", "attachment")
			c.Header("Content-Type", "application/octet-stream")
		}
		http.ServeContent(c.Writer, c.Request, name, time.Time{}, f)
		return
	}
	if strings.HasPrefix(path, "/portal/") {
		kind := ""
		q := c.Request.URL.Query()
		if op != "solutions" {
			q.Del("related")
			q.Del("sitemap")
		}
		if op != "showcase-featured" {
			q.Del("featured")
		}
		if strings.Contains(path, "/cases") {
			kind = "case"
		} else if strings.Contains(path, "/solutions") {
			kind = "solution"
		}
		if op == "showcase-featured" {
			q.Set("featured", "1")
		}
		list, err := s.public(ctx, kind, c.Param("slug"), code, q)
		if err != nil {
			response.ServerError(c, "内容读取失败")
			return
		}
		if c.Param("slug") != "" && list.Total == 0 {
			c.Status(404)
			return
		}
		if op == "case-filters" || op == "industries" {
			list.Items = []Public{}
		}
		response.Success(c, list)
		return
	}
	var data any
	var err error
	if c.Request.Method == "GET" {
		switch {
		case op == "portal-industries":
			data, err = s.industries(ctx)
		case strings.Contains(path, "portal-media"):
			var rows []Asset
			rows, err = s.media(ctx, id)
			data = rows
			if id != "" {
				if len(rows) == 0 {
					c.Status(404)
					return
				}
				data = rows[0]
			}
		default:
			var rows []Entry
			rows, err = s.entries(ctx, code)
			data = rows
			if code != "" {
				if len(rows) == 0 {
					c.Status(404)
					return
				}
				data = rows[0]
			}
			if op == "stats" {
				st := Stats{Total: len(rows)}
				for _, e := range rows {
					if e.Live != nil {
						st.Published++
					}
					if !e.Verified {
						st.Pending++
					}
				}
				data = st
			}
		}
	} else {
		user := fmt.Sprint(middleware.CurrentUserID(c))
		if h.log != nil {
			h.log.Info("官网内容操作", zap.String("user", user), zap.String("action", op), zap.String("id", code+id))
		}
		limit := int64(4 << 20)
		if op == "portal-media" {
			limit = maxFile + (64 << 10)
		}
		c.Request.Body = http.MaxBytesReader(c.Writer, c.Request.Body, limit)
		switch {
		case op == "portal-media":
			file, header, er := c.Request.FormFile("file")
			if er != nil {
				response.BadRequest(c, "上传失败")
				return
			}
			defer file.Close()
			if c.Query("part") != "" {
				n, _ := strconv.Atoi(c.Query("part"))
				total, _ := strconv.Atoi(c.Query("total"))
				data, err = s.part(ctx, file, header.Filename, user, c.Query("session"), n, total)
			} else {
				data, err = s.upload(ctx, file, header.Filename, user)
			}
		case id != "":
			var a Asset
			if c.Request.Method == "DELETE" {
				op = "delete"
				a.Version, _ = strconv.Atoi(c.Query("version"))
			} else if c.ShouldBindJSON(&a) != nil {
				response.BadRequest(c, "素材参数错误")
				return
			}
			err = s.updateAsset(ctx, id, op, a)
		case op == "portal-industries":
			var i Industry
			if c.ShouldBindJSON(&i) != nil {
				response.BadRequest(c, "行业参数错误")
				return
			}
			err = s.industry(ctx, i)
		case op == "portal-showcases":
			var e Entry
			if c.ShouldBindJSON(&e) != nil {
				response.BadRequest(c, "内容格式错误")
				return
			}
			data, err = s.save(ctx, e)
		default:
			var a Action
			if c.ShouldBindJSON(&a) != nil {
				response.BadRequest(c, "操作参数错误")
				return
			}
			if code != "" {
				a.Code = code
				a.Items = nil
			}
			err = s.act(ctx, op, a)
		}
	}
	if err != nil {
		if errors.Is(err, errConflict) {
			c.JSON(409, response.R{Code: 409, Message: errConflict.Error()})
			return
		}
		msg := "操作失败，请检查编号及数据"
		if len(err.Error()) > 0 && err.Error()[0] >= 128 {
			msg = err.Error()
		}
		response.BadRequest(c, msg)
		return
	}
	response.Success(c, data)
}

// @Summary 官网内容 GET /portal/solutions
// @Success 200 {object} response.R{data=portalshowcase.Collection}
// @Router /portal/solutions [get]
func (h handler) solutions(c *gin.Context) { h.serve(c, "/portal/solutions") }

// @Summary 官网内容 GET /portal/solutions/{slug}
// @Param slug path string true "标识"
// @Success 200 {object} response.R{data=portalshowcase.Collection}
// @Router /portal/solutions/{slug} [get]
func (h handler) solution(c *gin.Context) { h.serve(c, "/portal/solutions/{slug}") }

// @Summary 官网内容 GET /portal/cases
// @Success 200 {object} response.R{data=portalshowcase.Collection}
// @Router /portal/cases [get]
func (h handler) cases(c *gin.Context) { h.serve(c, "/portal/cases") }

// @Summary 官网内容 GET /portal/cases/{slug}
// @Param slug path string true "标识"
// @Success 200 {object} response.R{data=portalshowcase.Collection}
// @Router /portal/cases/{slug} [get]
func (h handler) caseDetail(c *gin.Context) { h.serve(c, "/portal/cases/{slug}") }

// @Summary 官网内容 GET /portal/industries
// @Success 200 {object} response.R{data=portalshowcase.Collection}
// @Router /portal/industries [get]
func (h handler) industries(c *gin.Context) { h.serve(c, "/portal/industries") }

// @Summary 官网内容 GET /portal/case-filters
// @Success 200 {object} response.R{data=portalshowcase.Collection}
// @Router /portal/case-filters [get]
func (h handler) filters(c *gin.Context) { h.serve(c, "/portal/case-filters") }

// @Summary 官网内容 GET /portal/showcase-featured
// @Success 200 {object} response.R{data=portalshowcase.Collection}
// @Router /portal/showcase-featured [get]
func (h handler) featured(c *gin.Context) { h.serve(c, "/portal/showcase-featured") }

// @Summary 官网内容 GET /portal/products/{code}/related
// @Param code path string true "标识"
// @Success 200 {object} response.R{data=portalshowcase.Collection}
// @Router /portal/products/{code}/related [get]
func (h handler) related(c *gin.Context) { h.serve(c, "/portal/products/{code}/related") }

// @Summary 官网内容 GET /portal/media/{id}/{variant}
// @Param id path string true "标识"
// @Param variant path string true "标识"
// @Success 200 {object} response.R
// @Router /portal/media/{id}/{variant} [get]
func (h handler) publicMedia(c *gin.Context) { h.serve(c, "/portal/media/{id}/{variant}") }

// @Summary 官网内容 GET /admin/portal-showcases
// @Security BearerAuth
// @Success 200 {object} response.R{data=[]portalshowcase.Entry}
// @Router /admin/portal-showcases [get]
func (h handler) list(c *gin.Context) { h.serve(c, "/admin/portal-showcases") }

// @Summary 官网内容 GET /admin/portal-showcases/stats
// @Security BearerAuth
// @Success 200 {object} response.R{data=portalshowcase.Stats}
// @Router /admin/portal-showcases/stats [get]
func (h handler) stats(c *gin.Context) { h.serve(c, "/admin/portal-showcases/stats") }

// @Summary 官网内容 GET /admin/portal-showcases/{code}
// @Security BearerAuth
// @Param code path string true "标识"
// @Success 200 {object} response.R{data=portalshowcase.Entry}
// @Router /admin/portal-showcases/{code} [get]
func (h handler) read(c *gin.Context) { h.serve(c, "/admin/portal-showcases/{code}") }

// @Summary 官网内容 POST /admin/portal-showcases
// @Security BearerAuth
// @Param body body portalshowcase.Entry true "请求"
// @Success 200 {object} response.R{data=portalshowcase.Entry}
// @Router /admin/portal-showcases [post]
func (h handler) save(c *gin.Context) { h.serve(c, "/admin/portal-showcases") }

// @Summary 官网内容 PUT /admin/portal-showcases/publication
// @Security BearerAuth
// @Param body body portalshowcase.Action true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-showcases/publication [put]
func (h handler) publish(c *gin.Context) { h.serve(c, "/admin/portal-showcases/publication") }

// @Summary 官网内容 POST /admin/portal-showcases/{code}/translation
// @Security BearerAuth
// @Param code path string true "标识"
// @Param body body portalshowcase.Action true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-showcases/{code}/translation [post]
func (h handler) translate(c *gin.Context) { h.serve(c, "/admin/portal-showcases/{code}/translation") }

// @Summary 官网内容 POST /admin/portal-showcases/{code}/translation/review
// @Security BearerAuth
// @Param code path string true "标识"
// @Param body body portalshowcase.Action true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-showcases/{code}/translation/review [post]
func (h handler) review(c *gin.Context) {
	h.serve(c, "/admin/portal-showcases/{code}/translation/review")
}

// @Summary 官网内容 PUT /admin/portal-showcases/{code}/verification
// @Security BearerAuth
// @Param code path string true "标识"
// @Param body body portalshowcase.Action true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-showcases/{code}/verification [put]
func (h handler) verify(c *gin.Context) { h.serve(c, "/admin/portal-showcases/{code}/verification") }

// @Summary 官网内容 GET /admin/portal-industries
// @Security BearerAuth
// @Success 200 {object} response.R{data=[]portalshowcase.Industry}
// @Router /admin/portal-industries [get]
func (h handler) industryList(c *gin.Context) { h.serve(c, "/admin/portal-industries") }

// @Summary 官网内容 POST /admin/portal-industries
// @Security BearerAuth
// @Param body body portalshowcase.Industry true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-industries [post]
func (h handler) industrySave(c *gin.Context) { h.serve(c, "/admin/portal-industries") }

// @Summary 官网内容 GET /admin/portal-media
// @Security BearerAuth
// @Success 200 {object} response.R{data=[]portalshowcase.Asset}
// @Router /admin/portal-media [get]
func (h handler) mediaList(c *gin.Context) { h.serve(c, "/admin/portal-media") }

// @Summary 官网内容 POST /admin/portal-media
// @Security BearerAuth
// @Param file formData file true "素材"
// @Success 200 {object} response.R{data=portalshowcase.Asset}
// @Router /admin/portal-media [post]
func (h handler) upload(c *gin.Context) { h.serve(c, "/admin/portal-media") }

// @Summary 官网内容 GET /admin/portal-media/{id}
// @Security BearerAuth
// @Param id path string true "标识"
// @Success 200 {object} response.R{data=portalshowcase.Asset}
// @Router /admin/portal-media/{id} [get]
func (h handler) metadata(c *gin.Context) { h.serve(c, "/admin/portal-media/{id}") }

// @Summary 官网内容 GET /admin/portal-media/{id}/{variant}
// @Security BearerAuth
// @Param id path string true "标识"
// @Param variant path string true "标识"
// @Success 200 {object} response.R
// @Router /admin/portal-media/{id}/{variant} [get]
func (h handler) privateMedia(c *gin.Context) { h.serve(c, "/admin/portal-media/{id}/{variant}") }

// @Summary 官网内容 PUT /admin/portal-media/{id}
// @Security BearerAuth
// @Param id path string true "标识"
// @Param body body portalshowcase.Asset true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-media/{id} [put]
func (h handler) update(c *gin.Context) { h.serve(c, "/admin/portal-media/{id}") }

// @Summary 官网内容 POST /admin/portal-media/{id}/retry
// @Security BearerAuth
// @Param id path string true "标识"
// @Param body body portalshowcase.Asset true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-media/{id}/retry [post]
func (h handler) retry(c *gin.Context) { h.serve(c, "/admin/portal-media/{id}/retry") }

// @Summary 官网内容 POST /admin/portal-media/{id}/poster
// @Security BearerAuth
// @Param id path string true "标识"
// @Param body body portalshowcase.Asset true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-media/{id}/poster [post]
func (h handler) poster(c *gin.Context) { h.serve(c, "/admin/portal-media/{id}/poster") }

// @Summary 官网内容 PUT /admin/portal-media/{id}/authorization
// @Security BearerAuth
// @Param id path string true "标识"
// @Param body body portalshowcase.Asset true "请求"
// @Success 200 {object} response.R
// @Router /admin/portal-media/{id}/authorization [put]
func (h handler) authorize(c *gin.Context) { h.serve(c, "/admin/portal-media/{id}/authorization") }

// @Summary 官网内容 DELETE /admin/portal-media/{id}
// @Security BearerAuth
// @Param id path string true "标识"
// @Success 200 {object} response.R
// @Router /admin/portal-media/{id} [delete]
func (h handler) remove(c *gin.Context) { h.serve(c, "/admin/portal-media/{id}") }
