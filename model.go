package main

import (
	"context"
	"encoding/json"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

const weights = "qwen2.5-0.5b-instruct-q4_k_m.gguf"

type conversation struct {
	Question         string `json:"question"`
	PreviousQuestion string `json:"previousQuestion"`
	PreviousReply    string `json:"previousReply"`
}

type assistant struct {
	runner string
	model  string
	slot   chan struct{}
}

func newAssistant(executable string) assistant {
	dir := filepath.Join(filepath.Dir(executable), "xiaotuo-model")
	return assistant{filepath.Join(dir, "llama-cli.exe"), filepath.Join(dir, weights), make(chan struct{}, 1)}
}

func (a assistant) ready() bool {
	for _, name := range []string{a.runner, a.model} {
		info, err := os.Stat(name)
		if err != nil || !info.Mode().IsRegular() || info.Size() == 0 {
			return false
		}
	}
	return true
}

func replyJSON(w http.ResponseWriter, status int, value any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(value)
}

func (a assistant) status(w http.ResponseWriter) {
	replyJSON(w, http.StatusOK, map[string]bool{"ready": a.ready()})
}

func (a assistant) chat(w http.ResponseWriter, r *http.Request) {
	fail := func(status int, message string) {
		replyJSON(w, status, map[string]string{"error": message})
	}
	var input conversation
	r.Body = http.MaxBytesReader(w, r.Body, 8192)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil ||
		strings.TrimSpace(input.Question) == "" || utf8.RuneCountInString(input.Question) > 400 ||
		utf8.RuneCountInString(input.PreviousQuestion) > 400 || utf8.RuneCountInString(input.PreviousReply) > 500 {
		fail(http.StatusBadRequest, "请将问题控制在 400 字以内。")
		return
	}
	if !a.ready() {
		fail(http.StatusServiceUnavailable, "小拓的本机模型还未安装。请用完整演示包，或把模型文件夹解压到 EXE 同级目录。")
		return
	}
	select {
	case a.slot <- struct{}{}:
		defer func() { <-a.slot }()
	default:
		fail(http.StatusTooManyRequests, "小拓正在处理另一条消息，请稍后再试。")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 85*time.Second)
	defer cancel()
	result, err := a.generate(ctx, input)
	if err != nil {
		fail(http.StatusServiceUnavailable, "本机模型这次未能回答，请稍后重试。")
		return
	}
	replyJSON(w, http.StatusOK, map[string]string{"reply": result})
}

func chatContent(value string) string {
	return strings.NewReplacer("<|", "＜｜", "|>", "｜＞", "\x00", "").Replace(value)
}

func (a assistant) generate(ctx context.Context, input conversation) (string, error) {
	prompt := "<|im_start|>system\n你叫小拓，是拓客客户拜访系统的助手。用简短中文回答工作问题。" +
		"帮助员工写拜访备注、跟进消息、整理思路。写示例时使用占位符，避免编造已经发生的事实。" +
		"你看不到实际业务记录，也不能代发消息或执行操作。查询实际待办请引导查看小拓的待办摘要。<|im_end|>\n"
	if input.PreviousQuestion != "" && input.PreviousReply != "" {
		prompt += "<|im_start|>user\n" + chatContent(input.PreviousQuestion) + "<|im_end|>\n" +
			"<|im_start|>assistant\n" + chatContent(input.PreviousReply) + "<|im_end|>\n"
	}
	prompt += "<|im_start|>user\n" + chatContent(input.Question) + "<|im_end|>\n<|im_start|>assistant\n"
	file, err := os.CreateTemp("", "xiaotuo-*.txt")
	if err != nil {
		return "", err
	}
	defer os.Remove(file.Name())
	_, writeErr := file.WriteString(prompt)
	closeErr := file.Close()
	if writeErr != nil {
		return "", writeErr
	}
	if closeErr != nil {
		return "", closeErr
	}

	command := exec.CommandContext(ctx, a.runner, "-m", a.model, "-f", file.Name(), "-n", "192",
		"-c", "4096", "-b", "256", "-ub", "128", "-ngl", "0", "-t", "4",
		"--no-display-prompt", "--no-conversation", "--no-perf", "--temp", "0.35", "--seed", "42")
	command.Dir = filepath.Dir(a.runner)
	configureModelProcess(command)
	output, err := command.Output()
	if err != nil {
		return "", err
	}
	answer := strings.TrimSpace(string(output))
	for _, end := range []string{"[end of text]", "<|im_end|>", "<|endoftext|>", "<|im_start|>"} {
		if before, _, found := strings.Cut(answer, end); found {
			answer = strings.TrimSpace(before)
		}
	}
	if answer == "" || !utf8.ValidString(answer) {
		return "", os.ErrInvalid
	}
	return answer, nil
}
