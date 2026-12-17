package main

import (
	"os/exec"
	"syscall"
)

func configureModelProcess(command *exec.Cmd) {
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
}
