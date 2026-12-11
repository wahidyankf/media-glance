package wiring_test

import (
	"regexp"
	"testing"
)

// @scenario specs/behaviours/mermaid.feature: A math label written in Mermaid syntax is set in STIX Two Math
func TestBehaviourRenderMathRuleSetsSTIXTwoMath(t *testing.T) {
	t.Parallel()

	host := newTestHost(t)
	view := unitViewer(t, host)
	body := unitResponse(t, view, "GET", "style.css", 200).Body.String()
	if !regexp.MustCompile(`math \{\s*font-family:\s*"STIX Two Math", math;`).MatchString(body) {
		t.Fatal("the served stylesheet no longer sets MathML to STIX Two Math")
	}
}
