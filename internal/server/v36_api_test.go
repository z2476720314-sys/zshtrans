package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/local/zshtrans/internal/config"
	"github.com/local/zshtrans/internal/engine"
	"github.com/local/zshtrans/internal/providers"
)

func TestThinkingFieldsMutualExclusion(t *testing.T) {
	p := config.Provider{ID: "demo", Protocol: "openai-completions", ThinkingStyle: "none"}

	noneFields := providers.ThinkingFields(p, config.Model{
		ID: "m1", Reasoning: "high", ThinkingParam: "none", ThinkingBudget: 2048,
	})
	if len(noneFields) != 0 {
		t.Fatalf("none mode should emit no thinking fields, got %v", noneFields)
	}

	budgetFields := providers.ThinkingFields(p, config.Model{
		ID: "m2", Reasoning: "off", ThinkingParam: "thinking_budget", ThinkingBudget: 2048,
	})
	if got := budgetFields["thinking_budget"]; got != 2048 {
		t.Fatalf("thinking_budget = %v, want 2048", got)
	}
	if _, hasEffort := budgetFields["reasoning_effort"]; hasEffort {
		t.Fatalf("thinking_budget mode must not emit reasoning_effort: %v", budgetFields)
	}

	effortFields := providers.ThinkingFields(p, config.Model{
		ID: "m3", Reasoning: "medium", ThinkingParam: "reasoning_effort", ThinkingBudget: 4096,
	})
	if got := effortFields["reasoning_effort"]; got != "medium" {
		t.Fatalf("reasoning_effort = %v, want medium", got)
	}
	if _, hasBudget := effortFields["thinking_budget"]; hasBudget {
		t.Fatalf("reasoning_effort mode must not emit thinking_budget: %v", effortFields)
	}
}

func TestModelEnabledClearKeysAndBaseURLValidation(t *testing.T) {
	exe, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	if filepath.Dir(config.Path()) != filepath.Dir(exe) || !strings.Contains(filepath.Base(exe), ".test") {
		t.Fatal("test requires isolated executable dir")
	}
	_ = os.Remove(config.Path())
	t.Cleanup(func() { _ = os.Remove(config.Path()) })

	cfg := config.Default()
	app := &App{store: config.NewStore(cfg), bus: newBus()}
	app.rebuild()
	s := New(app, nil)

	doPost := func(path, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, "http://127.0.0.1"+path, strings.NewReader(body))
		r.RemoteAddr = "127.0.0.1:12345"
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, r)
		return w
	}

	// 1. 非法 Base URL（带 query / fragment / userinfo / 非 http）必须拦截
	for _, bad := range []string{
		"ftp://example.com/v1",
		"https://user:pass@example.com/v1",
		"https://example.com/v1?token=1",
		"https://example.com/v1#frag",
	} {
		w := doPost("/api/settings", `{"providers":[{"id":"p1","label":"P1","enabled":true,"base_url":"`+bad+`","protocol":"openai-completions","key_ref":"p1","models":[{"id":"m1"}]}]}`)
		if w.Code != http.StatusBadRequest {
			t.Fatalf("base_url %q expected 400, got %d (%s)", bad, w.Code, w.Body.String())
		}
	}

	// 2. 启用 m1、禁用 m2；m2 不可被选为默认模型，m1 可以
	w := doPost("/api/settings", `{
		"default_provider":"p1:m2",
		"providers":[{"id":"p1","label":"P1","enabled":true,"base_url":"https://api.example.com/v1","protocol":"openai-completions","key_ref":"p1","models":[{"id":"m1"},{"id":"m2","enabled":false}]}],
		"api_keys":{"p1":"secret-1"}
	}`)
	if w.Code != http.StatusBadRequest {
		t.Fatalf("disabled model as default should return 400, got %d (%s)", w.Code, w.Body.String())
	}

	w = doPost("/api/settings", `{
		"default_provider":"p1:m1",
		"providers":[{"id":"p1","label":"P1","enabled":true,"base_url":"https://api.example.com/v1","protocol":"openai-completions","key_ref":"p1","models":[{"id":"m1"},{"id":"m2","enabled":false}]}],
		"api_keys":{"p1":"secret-1"}
	}`)
	if w.Code != http.StatusOK {
		t.Fatalf("valid settings should return 200, got %d (%s)", w.Code, w.Body.String())
	}

	// 验证只有 m1 进入引擎池，m2 未进入
	statuses := app.Engine().Statuses()
	hasM1, hasM2 := false, false
	for _, st := range statuses {
		if st.Name == "p1:m1" {
			hasM1 = true
		}
		if st.Name == "p1:m2" {
			hasM2 = true
		}
	}
	if !hasM1 || hasM2 {
		t.Fatalf("pool statuses mismatch: hasM1=%v hasM2=%v", hasM1, hasM2)
	}

	// 3. 显式清除密钥：清掉 p1 密钥时如果 default 仍指向 p1:m1 会被校验拦下；先置空 default 后清密钥应成功
	w = doPost("/api/settings", `{"default_provider":"","clear_keys":["p1"]}`)
	if w.Code != http.StatusOK {
		t.Fatalf("clear_keys expected 200, got %d (%s)", w.Code, w.Body.String())
	}
	if got := app.Config().APIKeys.Get("p1"); got != "" {
		t.Fatalf("expected p1 key cleared, got %q", got)
	}
}

func TestDraftModelsAndTestWithBaseURLKeyIsolation(t *testing.T) {
	var seenAuth string
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		seenAuth = r.Header.Get("Authorization")
		w.Header().Set("Content-Type", "application/json")
		switch {
		case strings.HasSuffix(r.URL.Path, "/models"):
			_, _ = w.Write([]byte(`{"data":[{"id":"draft-model"}]}`))
		case strings.HasSuffix(r.URL.Path, "/chat/completions"):
			_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"ok"}}]}`))
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer upstream.Close()

	cfg := config.Default()
	cfg.Providers = []config.Provider{{
		ID: "saved-p", Label: "Saved", Enabled: true,
		BaseURL:  "https://original.example.com/v1",
		Protocol: "openai-completions", KeyRef: "saved-p",
		Models: []config.Model{{ID: "m1"}},
	}}
	cfg.APIKeys.Set("saved-p", "super-secret-old-key")
	app := &App{store: config.NewStore(cfg), bus: newBus()}
	app.rebuild()
	s := New(app, nil)

	post := func(path string, payload any) *httptest.ResponseRecorder {
		raw, _ := json.Marshal(payload)
		r := httptest.NewRequest(http.MethodPost, "http://127.0.0.1"+path, strings.NewReader(string(raw)))
		r.RemoteAddr = "127.0.0.1:12345"
		r.Header.Set("Content-Type", "application/json")
		w := httptest.NewRecorder()
		s.Handler().ServeHTTP(w, r)
		return w
	}

	// 1. 修改了 base_url 的草稿，不传新 key 时绝不能把 saved-p 的旧密钥发给新地址
	seenAuth = ""
	w := post("/api/models", map[string]any{
		"provider_id": "saved-p",
		"provider": map[string]any{
			"id": "saved-p", "label": "Saved", "base_url": upstream.URL + "/v1",
			"protocol": "openai-completions", "key_ref": "saved-p",
		},
	})
	if w.Code != http.StatusBadRequest {
		t.Fatalf("changed base_url without new key should fail closed (400), got %d (%s)", w.Code, w.Body.String())
	}
	if seenAuth != "" {
		t.Fatalf("leaked saved key to changed base_url: %q", seenAuth)
	}

	// 2. 全新未保存的草稿提供方，传入临时 key，可以直接拉取模型和单模型测活
	seenAuth = ""
	w = post("/api/models", map[string]any{
		"provider_id": "brand-new",
		"key":         "temp-key",
		"provider": map[string]any{
			"id": "brand-new", "label": "Brand New", "base_url": upstream.URL + "/v1",
			"protocol": "openai-completions", "key_ref": "brand-new",
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("draft /api/models expected 200, got %d (%s)", w.Code, w.Body.String())
	}
	if seenAuth != "Bearer temp-key" {
		t.Fatalf("expected temp-key auth, got %q", seenAuth)
	}

	seenAuth = ""
	w = post("/api/test", map[string]any{
		"provider_id": "brand-new",
		"model_id":    "draft-model",
		"key":         "temp-key",
		"provider": map[string]any{
			"id": "brand-new", "label": "Brand New", "base_url": upstream.URL + "/v1",
			"protocol": "openai-completions", "key_ref": "brand-new",
		},
		"model": map[string]any{
			"id": "draft-model", "reasoning": "off", "thinking_param": "none",
		},
	})
	if w.Code != http.StatusOK {
		t.Fatalf("draft /api/test expected 200, got %d (%s)", w.Code, w.Body.String())
	}
	var res struct {
		OK bool `json:"ok"`
	}
	_ = json.Unmarshal(w.Body.Bytes(), &res)
	if !res.OK {
		t.Fatalf("draft /api/test expected ok=true, body=%s", w.Body.String())
	}
}

func TestCacheClearEndpoint(t *testing.T) {
	cfg := config.Default()
	app := &App{store: config.NewStore(cfg), bus: newBus()}
	app.eng = engine.New([]*providers.Provider{
		providers.NewProvider("mock", func(_ context.Context, text, _, _ string) (string, error) {
			return "translated:" + text, nil
		}),
	}, "mock", 5)
	s := New(app, nil)

	if _, err := app.Engine().Translate("hello", "en", "zh"); err != nil {
		t.Fatal(err)
	}
	if app.Engine().Len() != 1 {
		t.Fatalf("cache len = %d, want 1", app.Engine().Len())
	}

	// 非本机请求拒绝
	rRemote := httptest.NewRequest(http.MethodPost, "http://192.168.1.2/api/cache/clear", strings.NewReader("{}"))
	rRemote.RemoteAddr = "192.168.1.99:5555"
	wRemote := httptest.NewRecorder()
	s.Handler().ServeHTTP(wRemote, rRemote)
	if wRemote.Code != http.StatusForbidden {
		t.Fatalf("remote cache clear expected 403, got %d", wRemote.Code)
	}

	// 本机清空成功
	rLocal := httptest.NewRequest(http.MethodPost, "http://127.0.0.1/api/cache/clear", strings.NewReader("{}"))
	rLocal.RemoteAddr = "127.0.0.1:5555"
	wLocal := httptest.NewRecorder()
	s.Handler().ServeHTTP(wLocal, rLocal)
	if wLocal.Code != http.StatusOK {
		t.Fatalf("local cache clear expected 200, got %d", wLocal.Code)
	}
	if app.Engine().Len() != 0 {
		t.Fatalf("cache len after clear = %d, want 0", app.Engine().Len())
	}
}
