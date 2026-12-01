package main

import (
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

func testService(t *testing.T) (http.Handler, inventory, string) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if os.Getenv("DATABASE_URL") == "" || os.Getenv("REDIS_ADDR") == "" {
		t.Fatal("ENVIRONMENT: DATABASE_URL and REDIS_ADDR are required")
	}
	db, err := pgxpool.New(ctx, os.Getenv("DATABASE_URL"))
	if err != nil {
		t.Fatalf("ENVIRONMENT: database config: %v", err)
	}
	t.Cleanup(db.Close)
	if err := initSchema(ctx, db); err != nil {
		t.Fatalf("ENVIRONMENT: schema: %v", err)
	}
	cache := redis.NewClient(&redis.Options{Addr: os.Getenv("REDIS_ADDR"), MaxRetries: -1})
	t.Cleanup(func() { _ = cache.Close() })
	if err := cache.Ping(ctx).Err(); err != nil {
		t.Fatalf("ENVIRONMENT: redis: %v", err)
	}
	var suffix [8]byte
	if _, err := rand.Read(suffix[:]); err != nil {
		t.Fatal(err)
	}
	id := hex.EncodeToString(suffix[:])
	store := inventory{db: db, cache: cache, prefix: "qa:"}
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		defer cancel()
		_, _ = db.Exec(ctx, "DELETE FROM inventory_items WHERE id = $1", id)
		_ = cache.Del(ctx, store.prefix+id).Err()
	})
	return routes(store), store, id
}

func request(handler http.Handler, method, id, body string) *httptest.ResponseRecorder {
	response := httptest.NewRecorder()
	handler.ServeHTTP(response, httptest.NewRequest(method, "/items/"+id, strings.NewReader(body)))
	return response
}

func seed(t *testing.T, store inventory, id string, quantity int) {
	t.Helper()
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if _, err := store.db.Exec(ctx, "INSERT INTO inventory_items VALUES ($1, $2)", id, quantity); err != nil {
		t.Fatalf("ENVIRONMENT: seed item: %v", err)
	}
}

func quantity(t *testing.T, response *httptest.ResponseRecorder) int {
	t.Helper()
	var value item
	if response.Code != http.StatusOK || json.Unmarshal(response.Body.Bytes(), &value) != nil {
		t.Fatalf("unexpected response %d: %s", response.Code, response.Body.String())
	}
	return value.Quantity
}

func TestMissingItem(t *testing.T) {
	handler, _, id := testService(t)
	if response := request(handler, http.MethodGet, id, ""); response.Code != http.StatusNotFound {
		t.Fatalf("ASSERT_MISSING_ITEM: expected 404, got %d", response.Code)
	}
}

func TestCacheRefresh(t *testing.T) {
	handler, store, id := testService(t)
	seed(t, store, id, 2)
	if got := quantity(t, request(handler, http.MethodGet, id, "")); got != 2 {
		t.Fatalf("initial quantity = %d", got)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	if err := store.cache.Get(ctx, store.prefix+id).Err(); err != nil {
		t.Fatalf("ENVIRONMENT: cache was not primed: %v", err)
	}
	if response := request(handler, http.MethodPut, id, `{"quantity":5}`); response.Code != http.StatusNoContent {
		t.Fatalf("update returned %d", response.Code)
	}
	if got := quantity(t, request(handler, http.MethodGet, id, "")); got != 5 {
		t.Fatalf("ASSERT_CACHE_REFRESH: expected quantity 5, got %d", got)
	}
}

func TestPutCreatesItem(t *testing.T) {
	handler, store, id := testService(t)
	if response := request(handler, http.MethodPut, id, `{"quantity":7}`); response.Code != http.StatusNoContent {
		t.Fatalf("create returned %d", response.Code)
	}
	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
	defer cancel()
	var got int
	if err := store.db.QueryRow(ctx, "SELECT quantity FROM inventory_items WHERE id = $1", id).Scan(&got); err != nil || got != 7 {
		t.Fatalf("ASSERT_PUT_CREATES: expected stored quantity 7, got %d (%v)", got, err)
	}
	if got := quantity(t, request(handler, http.MethodGet, id, "")); got != 7 {
		t.Fatalf("created quantity = %d", got)
	}
}

func TestRejectNegativeQuantity(t *testing.T) {
	handler, _, id := testService(t)
	if response := request(handler, http.MethodPut, id, `{"quantity":-1}`); response.Code != http.StatusBadRequest {
		t.Fatalf("expected 400, got %d", response.Code)
	}
}
