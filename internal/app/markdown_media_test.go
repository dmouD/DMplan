package app

import (
	"context"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/egoist/mygo"
)

func TestMarkdownImageImport(t *testing.T) {
	notes := t.TempDir()
	st := newTestStore(t)
	svg := `<svg xmlns="http://www.w3.org/2000/svg"><circle r="4"/></svg>`
	for _, name := range []string{"diagram(1).svg", "架构 图.svg", "(a).svg"} {
		if err := os.WriteFile(filepath.Join(notes, name), []byte(svg), 0o600); err != nil {
			t.Fatal(err)
		}
	}
	lines := [][2]string{
		{`![示意](./diagram(1).svg)`, `![示意](@)`},
		{`![带标题](diagram\(1\).svg "图 1 (左)")`, `![带标题](@ "图 1 (左)")`},
		{`![图题](<./架构 图.svg> '图 2')`, `![图题](@ '图 2')`},
		{`![](架构%20图.svg?theme=dark#figure)`, `![](@)`},
		{`[![原图](./diagram(1).svg)](notes.md)`, `[![原图](@)](notes.md)`},
		{`<img data-src="./ignored.svg" src='(a).svg' alt="A > B" />`, `<img data-src="./ignored.svg" src='@' alt="A > B" />`},
		{`<Image src="./diagram(1).svg" alt="图" />`, `<Image src="@" alt="图" />`},
		{"<Image\n  src={ './架构 图.svg' }\n/>", "<Image\n  src={ '@' }\n/>"},
		{`![甲][DiA  gram] ![dia gram][] ![dia gram] [普通链接][dia gram]`, `![甲](@ "标题") ![dia gram](@ "标题") ![dia gram](@ "标题") [普通链接][dia gram]`},
		{`## 第二章`, `## 第二章`},
		{`[dia gram]: <架构 图.svg> "标题"`, `[dia gram]: <架构 图.svg> "标题"`},
		{`[dia gram]: missing.svg`, `[dia gram]: missing.svg`},
		{`![追加][dia gram]`, `![追加](@ "标题")`},
		{"- 列表\n    ![列表配图](diagram(1).svg)", "- 列表\n    ![列表配图](@)"},
	}
	var source, want strings.Builder
	for _, pair := range lines {
		source.WriteString(pair[0] + "\r\n")
		want.WriteString(pair[1] + "\r\n")
	}
	file := filepath.Join(notes, "笔记.mdx")
	if err := os.WriteFile(file, []byte(source.String()), 0o600); err != nil {
		t.Fatal(err)
	}
	api, err := NewDMplanAPI(Config{Store: st, Dialog: mockDialog{
		openFn: func(context.Context, mygo.OpenDialogOptions) ([]string, error) {
			return []string{file}, nil
		},
	}})
	if err != nil {
		t.Fatal(err)
	}
	result, err := api.ImportFile(context.Background(), nil)
	if err != nil || result.Canceled || len(result.Files) != 1 {
		t.Fatalf("ImportFile returned %+v, %v", result, err)
	}
	entries, err := os.ReadDir(st.MediaDir())
	if err != nil || len(entries) != 1 {
		t.Fatalf("expected one deduplicated image, got %v, %v", entries, err)
	}
	id := entries[0].Name()
	if data, err := os.ReadFile(filepath.Join(st.MediaDir(), id)); err != nil || string(data) != svg {
		t.Fatalf("wrong media content %q, %v", data, err)
	}
	got := result.Files[0].Content
	if expected := strings.ReplaceAll(want.String(), "@", "dmplan-media://"+id); got != expected {
		t.Fatalf("rewritten content\n%s\nwant\n%s", got, expected)
	}
	if again := ingestMarkdownLocalImages(notes, got, st); again != got {
		t.Fatalf("second import changed stored URIs:\n%s", again)
	}
	if saved, err := os.ReadFile(file); err != nil || string(saved) != source.String() {
		t.Fatalf("original file changed: %v", err)
	}
}

func TestMarkdownImageExamplesAreLiteral(t *testing.T) {
	tests := []struct{ name, example string }{
		{"inline", "`![图](x.svg)` 和 ```` <img src='x.svg'> ````"},
		{"inline with backtick", "``代码 ` ![图](x.svg)``"},
		{"multiline inline", "示例 `代码\n![图](x.svg)\n结尾`"},
		{"escaped", "\\![图](x.svg) \\<img src='x.svg'>"},
		{"tilde", "~~~md\n![图](x.svg)\n~~~"},
		{"longer fence", "````md\n```\n![图](x.svg)\n~~~\n<Image src='x.svg' />\n`````"},
		{"quoted", "> ```md\n> ![图](x.svg)\n> ```"},
		{"end of quote", "> ```md\n> ![图](x.svg)"},
		{"ordered list", "1. ~~~md\n   ![图](x.svg)\n   ~~~"},
		{"with BOM", "\uFEFF~~~md\r\n![图](x.svg)\r\n~~~"},
		{"indented", "    ![图](x.svg)\n\t<img src='x.svg'>"},
		{"after heading", "## 示例\n    ![图](x.svg)"},
		{"quoted indent", "正文\n>     ![图](x.svg)\n>     <img src='x.svg'>"},
		{"html", "<!-- ![图](x.svg) --> <code><img src='x.svg'></code>\n<pre>\n![图](x.svg)\n</pre>"},
		{"reference", "~~~\n[ref]: x.svg\n~~~\n![图][ref]"},
		{"non-static JSX", `<Image src={picture} /> <Image src={"x.svg" + suffix} />`},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := rewriteMarkdownImages(tt.example+"\n![示意](real.svg)", func(path string) string {
				if path != "real.svg" {
					t.Fatalf("example unexpectedly ingested %q", path)
				}
				return "uri"
			})
			if got != tt.example+"\n![示意](uri)" {
				t.Fatalf("unexpected rewrite: %s", got)
			}
		})
	}
}

func TestMarkdownImageMissingUnusedAndExternalTargets(t *testing.T) {
	notes := t.TempDir()
	st := newTestStore(t)
	unused := filepath.Join(notes, "unused.svg")
	if err := os.WriteFile(unused, []byte("<svg/>"), 0o600); err != nil {
		t.Fatal(err)
	}
	md := strings.Join([]string{
		"[link][pic]", "[pic]: unused.svg",
		"![a](./missing.svg)", "![b](https://example.org/image.png)", "![](//example.org/foo.png)",
		"![](data:image/svg+xml,%3Csvg/%3E)", "![c](dmplan-media://0123456789abcdef.svg)",
		"<img src='('>", "![](" + unused + ")", "![图片](./unused.svg", "![图][unknown]",
		"```md", "![示例](unused.svg)",
	}, "\n")
	if got := ingestMarkdownLocalImages(notes, md, st); got != md {
		t.Fatalf("unexpected rewrite: %s", got)
	}
	if _, err := os.Stat(st.MediaDir()); !os.IsNotExist(err) {
		t.Fatalf("unused or invalid media was copied: %v", err)
	}
}
