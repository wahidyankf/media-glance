package main_test

import (
	"go/parser"
	"go/token"
	"io/fs"
	"maps"
	"os"
	"path"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// TestArchitectureRulesReportSyntheticViolations proves each dependency rule with a table of imports, without
// touching the production sources. The rules follow the target layers of the hexagonal design.
func TestArchitectureRulesReportSyntheticViolations(t *testing.T) {
	t.Parallel()
	const mod = "github.com/wahidyankf/media-glance"
	cases := []struct {
		name    string
		pkg     string
		imports []string
		want    int
	}{
		{"domain imports os", "internal/domain/preview", []string{"os"}, 1},
		{"domain imports net/http", "internal/domain/preview", []string{"net/http"}, 1},
		{"domain imports a third-party module", "internal/domain/preview", []string{"github.com/x/y"}, 1},
		{"domain imports fmt", "internal/domain/preview", []string{"fmt"}, 0},
		{"domain imports the application", "internal/domain/preview", []string{mod + "/internal/application"}, 1},
		{"domain imports a sibling domain package", "internal/domain/preview", []string{mod + "/internal/domain/search"}, 0},
		{"application imports os/exec", "internal/application", []string{"os/exec"}, 1},
		{"application imports a domain package", "internal/application", []string{mod + "/internal/domain/search"}, 0},
		{"application imports an outbound adapter", "internal/application", []string{mod + "/internal/adapters/out/clock"}, 1},
		{"application imports strings and fmt", "internal/application", []string{"strings", "fmt"}, 0},
		{"in-adapter imports an outbound adapter", "internal/adapters/in/cli", []string{mod + "/internal/adapters/out/clock"}, 1},
		{"in-adapter imports another in-adapter", "internal/adapters/in/cli", []string{mod + "/internal/adapters/in/http"}, 1},
		{"in-adapter imports the application", "internal/adapters/in/cli", []string{mod + "/internal/application"}, 0},
		{"in-adapter imports a third-party module", "internal/adapters/in/cli", []string{"github.com/x/y"}, 0},
		{"out-adapter imports another outbound adapter", "internal/adapters/out/render", []string{mod + "/internal/adapters/out/clock"}, 1},
		{"out-adapter imports wiring", "internal/adapters/out/render", []string{mod + "/internal/wiring"}, 1},
		{"out-adapter imports the domain", "internal/adapters/out/render", []string{mod + "/internal/domain/search"}, 0},
		{"main imports wiring", "", []string{mod + "/internal/wiring"}, 0},
		{"main imports the in cli adapter", "", []string{mod + "/internal/adapters/in/cli"}, 0},
		{"main imports a domain package", "", []string{mod + "/internal/domain/preview"}, 1},
		{"main imports an outbound adapter", "", []string{mod + "/internal/adapters/out/clock"}, 1},
		{"main imports a third-party module", "", []string{"github.com/x/y"}, 1},
		{"wiring imports an outbound adapter", "internal/wiring", []string{mod + "/internal/adapters/out/clock"}, 0},
		{"application imports a testkit", "internal/application", []string{mod + "/internal/testkit"}, 1},
		{"domain imports web", "internal/domain/preview", []string{mod + "/web"}, 1},
		{"domain imports a package that fits no layer", "internal/domain/preview", []string{mod + "/internal/media"}, 1},
		{"a package that fits no layer", "internal/media", []string{"fmt"}, 1},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()
			got := violations(tc.pkg, tc.imports)
			if len(got) != tc.want {
				t.Fatalf("violations(%q, %q) = %q, want %d", tc.pkg, tc.imports, got, tc.want)
			}
		})
	}
}

// TestArchitectureProductionPackagesFollowTheLayers reads the imports of every production Go file in the module and
// checks them against the dependency rules. A package listed in migrating is still being moved into its layer; its
// findings are logged, not failed, and the list shrinks to empty as the migration completes.
func TestArchitectureProductionPackagesFollowTheLayers(t *testing.T) {
	t.Parallel()
	packages, err := productionImports(os.DirFS("."))
	if err != nil {
		t.Fatal(err)
	}
	if len(packages) == 0 {
		t.Fatal("no production package found")
	}
	for _, pkg := range slices.Sorted(maps.Keys(packages)) {
		found := violations(pkg, packages[pkg])
		if migrating[pkg] {
			for _, finding := range found {
				t.Logf("migrating %q: %s", pkg, finding)
			}
			continue
		}
		for _, finding := range found {
			t.Errorf("%q: %s", pkg, finding)
		}
	}
}

// migrating lists the package directories that the migration has not moved into a layer yet.
var migrating = map[string]bool{"": true, "internal/media": true}

// skippedDirectories holds generated, vendored, and tool directories that contain no module source.
var skippedDirectories = map[string]bool{
	".git": true, ".deps": true, "node_modules": true, "worktrees": true, "build": true, "dist": true,
	"local-tmp": true, "coverage": true, ".coverage": true, "test-results": true, "playwright-report": true,
}

// productionImports maps each package directory to the imports of its production files, read without type checking.
func productionImports(fsys fs.FS) (map[string][]string, error) {
	packages := map[string][]string{}
	files := token.NewFileSet()
	err := fs.WalkDir(fsys, ".", func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		if entry.IsDir() {
			if name != "." && (skippedDirectories[name] || strings.HasPrefix(entry.Name(), ".") || name == "web/vendor") {
				return fs.SkipDir
			}
			return nil
		}
		if !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			return nil
		}
		source, err := fs.ReadFile(fsys, name)
		if err != nil {
			return err
		}
		parsed, err := parser.ParseFile(files, name, source, parser.ImportsOnly)
		if err != nil {
			return err
		}
		pkg := path.Dir(name)
		if pkg == "." {
			pkg = ""
		}
		imports := packages[pkg]
		for _, spec := range parsed.Imports {
			value, err := strconv.Unquote(spec.Path.Value)
			if err != nil {
				return err
			}
			imports = append(imports, value)
		}
		packages[pkg] = imports
		return nil
	})
	return packages, err
}

// modulePath is the import path prefix of every package in this module.
const modulePath = "github.com/wahidyankf/media-glance"

// domainStd lists the standard packages the domain layer may import.
var domainStd = map[string]bool{
	"bytes": true, "cmp": true, "encoding/hex": true, "errors": true, "fmt": true, "io": true, "maps": true,
	"net/url": true, "path": true, "path/filepath": true, "slices": true, "sort": true, "strings": true,
	"time": true, "unicode": true, "unicode/utf8": true,
}

// applicationDeny lists the standard packages the application layer may not import.
var applicationDeny = map[string]bool{
	"os": true, "os/exec": true, "net": true, "net/http": true, "syscall": true, "os/signal": true,
	"crypto/rand": true, "math/rand": true, "database/sql": true,
}

// violations returns one message per import of a production file in pkg that breaks a dependency rule. pkg is
// the package directory relative to the module root, and "" is the root main package.
func violations(pkg string, imports []string) []string {
	from := layerOf(pkg)
	if from == "" {
		return []string{pkg + ": package fits no layer"}
	}
	var found []string
	for _, imp := range imports {
		if reason := importViolation(pkg, from, imp); reason != "" {
			found = append(found, imp+": "+reason)
		}
	}
	return found
}

// layerOf names the layer of a package directory, or returns "" when it fits none.
func layerOf(pkg string) string {
	switch {
	case pkg == "":
		return "main"
	case within(pkg, "internal/domain"):
		return "domain"
	case within(pkg, "internal/application"):
		return "application"
	case within(pkg, "internal/adapters/in"):
		return "in"
	case within(pkg, "internal/adapters/out"):
		return "out"
	case within(pkg, "internal/wiring"):
		return "wiring"
	case within(pkg, "internal/testkit"):
		return "testkit"
	case within(pkg, "web"):
		return "web"
	default:
		return ""
	}
}

// within reports whether pkg is root or a package below it.
func within(pkg, root string) bool {
	return pkg == root || strings.HasPrefix(pkg, root+"/")
}

// importViolation explains why one import of a package in layer from breaks a rule, or returns "" when it is allowed.
func importViolation(pkg, from, imp string) string {
	if imp == modulePath || strings.HasPrefix(imp, modulePath+"/") {
		return localViolation(pkg, from, strings.TrimPrefix(strings.TrimPrefix(imp, modulePath), "/"))
	}
	if !isStd(imp) {
		if from == "domain" || from == "application" || from == "main" {
			return "third-party modules are not allowed in " + from
		}
		return ""
	}
	switch {
	case from == "domain" && !domainStd[imp]:
		return "the domain may import only its standard allow list"
	case from == "application" && applicationDeny[imp]:
		return "the application may not import this standard package"
	}
	return ""
}

// localViolation explains why an import of a module package breaks a rule, or returns "" when it is allowed.
func localViolation(pkg, from, target string) string {
	to := layerOf(target)
	switch {
	case to == "":
		return "package fits no layer"
	case to == "testkit" && from != "testkit":
		return "testkit is imported only by tests"
	case to == "web" && from != "wiring":
		return "web is imported only by wiring and tests"
	case target == pkg:
		return ""
	}
	switch from {
	case "domain":
		if to != "domain" {
			return "the domain may import only the domain"
		}
	case "application", "in", "out":
		if to != "domain" && to != "application" {
			return from + " may import only the domain and the application"
		}
	case "main":
		if target != "internal/wiring" && target != "internal/adapters/in/cli" {
			return "main may import only wiring and the cli adapter"
		}
	case "wiring", "web", "testkit":
		// Wiring assembles every layer; the others import nothing local here.
	}
	if (to == "in" || to == "out") && from != "wiring" && from != "main" {
		return "only wiring assembles adapters"
	}
	return ""
}

// isStd reports whether an import path is in the standard library, whose first element has no dot.
func isStd(imp string) bool {
	first, _, _ := strings.Cut(imp, "/")
	return !strings.Contains(first, ".")
}
