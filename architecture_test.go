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
		{"testkit imports wiring", "internal/testkit", []string{mod + "/internal/wiring"}, 1},
		{"testkit imports an inbound adapter", "internal/testkit", []string{mod + "/internal/adapters/in/httpapi"}, 1},
		{"testkit imports the application", "internal/testkit", []string{mod + "/internal/application"}, 0},
		{"testkit imports a domain package", "internal/testkit", []string{mod + "/internal/domain/registry"}, 0},
		{"web imports wiring", "web", []string{mod + "/internal/wiring"}, 1},
		{"web imports a domain package", "web", []string{mod + "/internal/domain/preview"}, 1},
		{"web imports embed", "web", []string{"embed"}, 0},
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
// checks them against the dependency rules.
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
		for _, finding := range violations(pkg, packages[pkg]) {
			t.Errorf("%q: %s", pkg, finding)
		}
	}
	if missing := missingLayers(slices.Collect(maps.Keys(packages))); len(missing) != 0 {
		t.Errorf("layers with no production package: %q", missing)
	}
}

// TestArchitectureMissingLayersAreReported proves that a layer with no package is reported, so a walk that misses a
// directory cannot pass by checking nothing.
func TestArchitectureMissingLayersAreReported(t *testing.T) {
	t.Parallel()
	all := []string{
		"", "internal/domain/preview", "internal/application", "internal/adapters/in/cli",
		"internal/adapters/out/clock", "internal/wiring",
	}
	if missing := missingLayers(all); len(missing) != 0 {
		t.Fatalf("complete layout reported missing %q", missing)
	}
	for index, layer := range []string{"main", "domain", "application", "in", "out", "wiring"} {
		without := slices.Delete(slices.Clone(all), index, index+1)
		if missing := missingLayers(without); !slices.Equal(missing, []string{layer}) {
			t.Errorf("without %s: missing = %q", layer, missing)
		}
	}
}

// skippedDirectory reports whether name is a generated, vendored, or tool directory that holds no module source.
func skippedDirectory(name string) bool {
	return map[string]bool{
		".git": true, ".deps": true, "node_modules": true, "worktrees": true, "build": true, "dist": true,
		"local-tmp": true, "coverage": true, ".coverage": true, "test-results": true, "playwright-report": true,
	}[name]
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
			return skipDirectory(name, entry)
		}
		if !strings.HasSuffix(name, ".go") || strings.HasSuffix(name, "_test.go") {
			return nil
		}
		imports, err := fileImports(fsys, files, name)
		if err != nil {
			return err
		}
		pkg := packageDirectory(name)
		packages[pkg] = append(packages[pkg], imports...)
		return nil
	})
	return packages, err
}

// skipDirectory skips a directory that holds no module source.
func skipDirectory(name string, entry fs.DirEntry) error {
	if name != "." && (skippedDirectory(name) || strings.HasPrefix(entry.Name(), ".") || name == "web/vendor") {
		return fs.SkipDir
	}
	return nil
}

// fileImports returns the import paths of one Go file, read without type checking.
func fileImports(fsys fs.FS, files *token.FileSet, name string) ([]string, error) {
	source, err := fs.ReadFile(fsys, name)
	if err != nil {
		return nil, err
	}
	parsed, err := parser.ParseFile(files, name, source, parser.ImportsOnly)
	if err != nil {
		return nil, err
	}
	imports := make([]string, 0, len(parsed.Imports))
	for _, spec := range parsed.Imports {
		value, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			return nil, err
		}
		imports = append(imports, value)
	}
	return imports, nil
}

// packageDirectory returns the package directory of a file relative to the module root, "" for the root.
func packageDirectory(name string) string {
	if pkg := path.Dir(name); pkg != "." {
		return pkg
	}
	return ""
}

// modulePath is the import path prefix of every package in this module.
const modulePath = "github.com/wahidyankf/media-glance"

// domainStd reports whether the domain layer may import the standard package imp.
func domainStd(imp string) bool {
	return map[string]bool{
		"bytes": true, "cmp": true, "encoding/hex": true, "errors": true, "fmt": true, "io": true, "maps": true,
		"net/url": true, "path": true, "path/filepath": true, "slices": true, "sort": true, "strings": true,
		"time": true, "unicode": true, "unicode/utf8": true,
	}[imp]
}

// applicationDeny reports whether the application layer may not import the standard package imp.
func applicationDeny(imp string) bool {
	return map[string]bool{
		"os": true, "os/exec": true, "net": true, "net/http": true, "syscall": true, "os/signal": true,
		"crypto/rand": true, "math/rand": true, "database/sql": true,
	}[imp]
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
		return thirdPartyViolation(from)
	}
	return standardViolation(from, imp)
}

// thirdPartyViolation returns why a layer may not import a third-party module, or "" when it may.
func thirdPartyViolation(from string) string {
	if from == "domain" || from == "application" || from == "main" {
		return "third-party modules are not allowed in " + from
	}
	return ""
}

// standardViolation returns why a layer may not import a standard package, or "" when it may.
func standardViolation(from, imp string) string {
	switch {
	case from == "domain" && !domainStd(imp):
		return "the domain may import only its standard allow list"
	case from == "application" && applicationDeny(imp):
		return "the application may not import this standard package"
	}
	return ""
}

// localViolation explains why an import of a module package breaks a rule, or returns "" when it is allowed.
// sharedViolation decides an import that the same rule governs for every layer: an unknown package, the test kit,
// the web assets, and the package itself.
func sharedViolation(pkg, from, toLayer, target string) (string, bool) {
	switch {
	case toLayer == "":
		return "package fits no layer", true
	case toLayer == "testkit" && from != "testkit":
		return "testkit is imported only by tests", true
	case toLayer == "web" && from != "wiring":
		return "web is imported only by wiring and tests", true
	case target == pkg:
		return "", true
	}
	return "", false
}

func localViolation(pkg, from, target string) string {
	toLayer := layerOf(target)
	if reason, decided := sharedViolation(pkg, from, toLayer, target); decided {
		return reason
	}
	if reason := layerViolation(from, toLayer, target); reason != "" {
		return reason
	}
	if isAdapter(toLayer) && from != "wiring" && from != "main" {
		return "only wiring assembles adapters"
	}
	return ""
}

// isAdapter reports whether layer is an inbound or outbound adapter layer.
func isAdapter(layer string) bool {
	return layer == "in" || layer == "out"
}

// layerViolation returns why the layer from may not import the local package target in layer toLayer.
func layerViolation(from, toLayer, target string) string {
	switch from {
	case "main":
		if target != "internal/wiring" && target != "internal/adapters/in/cli" {
			return "main may import only wiring and the cli adapter"
		}
	case "wiring":
		// Wiring assembles every layer.
	default:
		if rule := layerRule(from); !slices.Contains(rule.allowed, toLayer) {
			return rule.reason
		}
	}
	return ""
}

// importRule is the module layers a layer may import and the reason given when it imports another.
type importRule struct {
	allowed []string
	reason  string
}

// layerRule returns the import rule of a layer other than main and wiring.
func layerRule(from string) importRule {
	inner := []string{"domain", "application"}
	return map[string]importRule{
		"domain":      {allowed: []string{"domain"}, reason: "the domain may import only the domain"},
		"application": {allowed: inner, reason: "application may import only the domain and the application"},
		"in":          {allowed: inner, reason: "in may import only the domain and the application"},
		"out":         {allowed: inner, reason: "out may import only the domain and the application"},
		"testkit":     {allowed: inner, reason: "testkit may import only the domain and the application"},
		"web":         {allowed: nil, reason: "web imports no other package of the module"},
	}[from]
}

// isStd reports whether an import path is in the standard library, whose first element has no dot.
func isStd(imp string) bool {
	first, _, _ := strings.Cut(imp, "/")
	return !strings.Contains(first, ".")
}

// missingLayers returns each expected layer that none of pkgs belongs to, in layer order.
func missingLayers(pkgs []string) []string {
	present := map[string]bool{}
	for _, pkg := range pkgs {
		present[layerOf(pkg)] = true
	}
	var missing []string
	for _, layer := range []string{"main", "domain", "application", "in", "out", "wiring"} {
		if !present[layer] {
			missing = append(missing, layer)
		}
	}
	return missing
}
