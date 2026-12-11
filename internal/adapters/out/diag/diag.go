// Package diag reports background failures as one "label: error" line each on a writer, normally stderr.
package diag

import (
	"io"
	"log"
)

// Logger writes one line per report. It is safe for concurrent use.
type Logger struct {
	out *log.Logger
}

// New returns a logger writing to w.
func New(w io.Writer) *Logger {
	return &Logger{out: log.New(w, "", 0)}
}

// Report writes "label: err".
func (l *Logger) Report(label string, err error) {
	l.out.Println(label+":", err)
}

// Writer returns the writer reports go to.
func (l *Logger) Writer() io.Writer {
	return l.out.Writer()
}
