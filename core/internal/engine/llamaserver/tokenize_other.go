//go:build !windows

package llamaserver

import "context"

// start fails: the bundled tool exists for Windows only.
func (t *Tokenizer) start(context.Context, string, ...string) (out []byte, exit int, err error) {
	return nil, -1, errTokenizeStart
}
