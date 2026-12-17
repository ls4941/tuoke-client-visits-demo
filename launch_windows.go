package main

import (
	"embed"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"syscall"
	"time"
	"unsafe"
)

//go:embed index.html style.css route-planner.js xiaotuo.js demo-data.js map-data.js features.js app.js
var webFiles embed.FS

func open(target, directory string) bool {
	shell := syscall.NewLazyDLL("shell32.dll").NewProc("ShellExecuteW")
	verb, _ := syscall.UTF16PtrFromString("open")
	file, fileErr := syscall.UTF16PtrFromString(target)
	dir, dirErr := syscall.UTF16PtrFromString(directory)
	if fileErr != nil || dirErr != nil {
		return false
	}
	result, _, _ := shell.Call(0, uintptr(unsafe.Pointer(verb)), uintptr(unsafe.Pointer(file)), 0, uintptr(unsafe.Pointer(dir)), 1)
	return result > 32
}

func openWeCom() bool {
	for _, key := range []string{"ProgramFiles(x86)", "ProgramFiles", "ProgramW6432", "LOCALAPPDATA"} {
		base := os.Getenv(key)
		if base == "" {
			continue
		}
		for _, folder := range []string{"WXWork", "WeCom", "Tencent/WXWork", "Tencent/WeCom"} {
			for _, name := range []string{"WXWork.exe", "WeCom.exe"} {
				app := filepath.Join(base, folder, name)
				if info, err := os.Stat(app); err == nil && info.Mode().IsRegular() && open(app, filepath.Dir(app)) {
					return true
				}
			}
		}
	}
	return false
}

func showMessage(message string) {
	proc := syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")
	title, _ := syscall.UTF16PtrFromString("拓客演示")
	body, _ := syscall.UTF16PtrFromString(message)
	_, _, _ = proc.Call(0, uintptr(unsafe.Pointer(body)), uintptr(unsafe.Pointer(title)), 0x40)
}

func main() {
	listener, err := net.Listen("tcp4", "127.0.0.1:18755")
	if err != nil {
		listener, err = net.Listen("tcp4", "127.0.0.1:0")
	}
	if err != nil {
		showMessage("无法启动本地演示。可双击项目目录里的 index.html。")
		return
	}
	defer listener.Close()
	host := listener.Addr().String()
	origin := "http://" + host
	executable, _ := os.Executable()
	model := newAssistant(executable)
	static := http.FileServer(http.FS(webFiles))
	handler := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Cache-Control", "no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Host != host {
			http.Error(w, "Invalid host", http.StatusForbidden)
			return
		}
		switch {
		case r.Method == http.MethodGet && r.URL.Path == "/xiaotuo-status":
			model.status(w)
		case r.Method == http.MethodPost && r.URL.Path == "/amap-matrix":
			if r.Header.Get("Origin") != origin || r.Header.Get("X-Tuoke-Launch") != "1" {
				http.Error(w, "Invalid origin", http.StatusForbidden)
				return
			}
			amapMatrix(w, r)
		case r.Method == http.MethodPost && r.URL.Path == "/xiaotuo-chat":
			if r.Header.Get("Origin") != origin || r.Header.Get("X-Tuoke-Launch") != "1" {
				http.Error(w, "Invalid origin", http.StatusForbidden)
				return
			}
			model.chat(w, r)
		case r.Method == http.MethodPost && r.URL.Path == "/open-wecom":
			if r.Header.Get("Origin") != origin || r.Header.Get("X-Tuoke-Launch") != "1" {
				http.Error(w, "Invalid origin", http.StatusForbidden)
			} else if !openWeCom() {
				http.Error(w, "WeCom unavailable", http.StatusNotFound)
			} else {
				w.WriteHeader(http.StatusNoContent)
			}
		default:
			static.ServeHTTP(w, r)
		}
	})
	server := &http.Server{Handler: handler, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 10 * time.Second, WriteTimeout: 95 * time.Second, IdleTimeout: 45 * time.Second}
	go func() {
		if !open(origin+"/?desktop=1", "") {
			showMessage("请在浏览器地址栏输入 " + origin + "/")
		}
	}()
	timer := time.AfterFunc(4*time.Hour, func() { _ = server.Close() })
	defer timer.Stop()
	_ = server.Serve(listener)
}
