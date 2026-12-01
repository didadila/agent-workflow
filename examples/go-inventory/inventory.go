package main

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/redis/go-redis/v9"
)

type item struct {
	ID       string `json:"id"`
	Quantity int    `json:"quantity"`
}

type inventory struct {
	db     *pgxpool.Pool
	cache  *redis.Client
	prefix string
}

var errItemMissing = errors.New("item missing")

func initSchema(ctx context.Context, db *pgxpool.Pool) error {
	_, err := db.Exec(ctx, `CREATE TABLE IF NOT EXISTS inventory_items (
		id text PRIMARY KEY,
		quantity integer NOT NULL CHECK (quantity >= 0)
	)`)
	return err
}

func (s inventory) get(ctx context.Context, id string) (item, error) {
	var value item
	if cached, err := s.cache.Get(ctx, s.prefix+id).Bytes(); err == nil && json.Unmarshal(cached, &value) == nil && value.ID == id {
		return value, nil
	}
	value.ID = id
	err := s.db.QueryRow(ctx, "SELECT quantity FROM inventory_items WHERE id = $1", id).Scan(&value.Quantity)
	if errors.Is(err, pgx.ErrNoRows) {
		return item{}, errItemMissing
	}
	if err != nil {
		return item{}, err
	}
	data, err := json.Marshal(value)
	if err == nil {
		_ = s.cache.Set(ctx, s.prefix+id, data, 10*time.Second).Err()
	}
	return value, nil
}

func (s inventory) put(ctx context.Context, value item) error {
	_, err := s.db.Exec(ctx, `INSERT INTO inventory_items (id, quantity) VALUES ($1, $2)
		ON CONFLICT (id) DO UPDATE SET quantity = EXCLUDED.quantity`, value.ID, value.Quantity)
	if err != nil {
		return err
	}
	return s.cache.Del(ctx, s.prefix+value.ID).Err()
}
