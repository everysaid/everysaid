package phones

import (
	"context"
	"os"
)

// Stopping is how the user stops a run (plugins.Context.Stopping): Gently done, a tool is
// interrupted as by Ctrl-C (it ends by its own handling); Now done, it is killed. Zero: never.
type Stopping struct{ Gently, Now context.Context }

// Stopped is whether the user asked the run to stop.
func (s Stopping) Stopped() bool { return s.Gently != nil && s.Gently.Err() != nil }

// Watch stops the started process as s says, until the returned func is called (after its Wait).
func (s Stopping) Watch(p *os.Process) (done func()) {
	if s.Gently == nil || s.Now == nil {
		return func() {}
	}
	end := make(chan struct{})
	go func() {
		select {
		case <-end:
			return
		case <-s.Gently.Done():
			p.Signal(os.Interrupt) // not on Windows: there only killed
		}
		select {
		case <-end:
		case <-s.Now.Done():
			p.Kill()
		}
	}()
	return func() { close(end) }
}
