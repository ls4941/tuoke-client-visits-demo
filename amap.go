package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"regexp"
	"strconv"
	"strings"
	"sync"
	"time"
)

var amapCoordinate = regexp.MustCompile(`^-?[0-9]{1,3}\.[0-9]{6},-?[0-9]{1,2}\.[0-9]{6}$`)
var amapSlot = make(chan struct{}, 1)

type drivingMatrix struct {
	Seconds [][]int `json:"seconds"`
	Meters  [][]int `json:"meters"`
}

func amapMatrix(w http.ResponseWriter, r *http.Request) {
	fail := func(code int, message string) {
		replyJSON(w, code, map[string]string{"error": message})
	}
	key := strings.TrimSpace(os.Getenv("TUOKE_AMAP_WEB_KEY"))
	if key == "" {
		fail(http.StatusServiceUnavailable, "未配置高德 Web 服务 Key。")
		return
	}
	var input struct {
		Points []string `json:"points"`
	}
	r.Body = http.MaxBytesReader(w, r.Body, 2048)
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil || len(input.Points) < 2 || len(input.Points) > 10 {
		fail(http.StatusBadRequest, "点位格式无效。")
		return
	}
	for _, point := range input.Points {
		if !amapCoordinate.MatchString(point) {
			fail(http.StatusBadRequest, "点位格式无效。")
			return
		}
		lngText, latText, _ := strings.Cut(point, ",")
		lng, _ := strconv.ParseFloat(lngText, 64)
		lat, _ := strconv.ParseFloat(latText, 64)
		if lng < -180 || lng > 180 || lat < -90 || lat > 90 {
			fail(http.StatusBadRequest, "点位超出范围。")
			return
		}
	}
	select {
	case amapSlot <- struct{}{}:
		defer func() { <-amapSlot }()
	default:
		fail(http.StatusTooManyRequests, "另一条路线正在计算。")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 13*time.Second)
	defer cancel()
	client := &http.Client{CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	matrix, err := collectDrivingMatrix(ctx, client, "https://restapi.amap.com/v3/distance", key, input.Points)
	if err != nil {
		fail(http.StatusBadGateway, "高德未返回完整驾车耗时。")
		return
	}
	replyJSON(w, http.StatusOK, matrix)
}

func collectDrivingMatrix(ctx context.Context, client *http.Client, endpoint, key string, points []string) (drivingMatrix, error) {
	n := len(points)
	matrix := drivingMatrix{Seconds: make([][]int, n), Meters: make([][]int, n)}
	for i := range points {
		matrix.Seconds[i] = make([]int, n)
		matrix.Meters[i] = make([]int, n)
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	gate := make(chan struct{}, 3)
	errors := make(chan error, n)
	var workers sync.WaitGroup
	for destination := range points {
		workers.Add(1)
		go func() {
			defer workers.Done()
			select {
			case gate <- struct{}{}:
				defer func() { <-gate }()
			case <-ctx.Done():
				errors <- ctx.Err()
				return
			}
			if err := fillDrivingColumn(ctx, client, endpoint, key, points, destination, matrix); err != nil {
				errors <- err
				cancel()
			}
		}()
	}
	workers.Wait()
	close(errors)
	return matrix, <-errors
}

func fillDrivingColumn(ctx context.Context, client *http.Client, endpoint, key string, points []string, destination int, matrix drivingMatrix) error {
	var sourceIndices []int
	var origins []string
	for source, point := range points {
		if point != points[destination] {
			sourceIndices = append(sourceIndices, source)
			origins = append(origins, point)
		}
	}
	if len(origins) == 0 {
		return nil
	}
	values := url.Values{"key": {key}, "origins": {strings.Join(origins, "|")}, "destination": {points[destination]}, "type": {"1"}}
	request, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint+"?"+values.Encode(), nil)
	if err != nil {
		return err
	}
	response, err := client.Do(request)
	if err != nil {
		return err
	}
	defer response.Body.Close()
	var data struct {
		Status  string
		Results []struct {
			OriginID string `json:"origin_id"`
			Duration string
			Distance string
			Code     string
		}
	}
	if response.StatusCode != http.StatusOK || json.NewDecoder(io.LimitReader(response.Body, 64<<10)).Decode(&data) != nil ||
		data.Status != "1" || len(data.Results) != len(origins) {
		return fmt.Errorf("incomplete driving column")
	}
	seen := make(map[int]bool, len(origins))
	for _, leg := range data.Results {
		index, indexErr := strconv.Atoi(leg.OriginID)
		seconds, durationErr := strconv.Atoi(leg.Duration)
		meters, distanceErr := strconv.Atoi(leg.Distance)
		if indexErr != nil || index < 1 || index > len(origins) || seen[index] ||
			durationErr != nil || distanceErr != nil || seconds < 0 || meters < 0 || leg.Code != "" {
			return fmt.Errorf("invalid driving leg")
		}
		seen[index] = true
		source := sourceIndices[index-1]
		matrix.Seconds[source][destination] = seconds
		matrix.Meters[source][destination] = meters
	}
	return nil
}
