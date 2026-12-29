package app

import (
	"html"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strings"

	"dmplan/internal/store"
)

// Only copy images that are actually used, and only once per imported document.
func ingestMarkdownLocalImages(mdDir, markdown string, st *store.Store) string {
	if mdDir == "" || st == nil || (!strings.Contains(markdown, "![") && !strings.Contains(markdown, "<")) {
		return markdown
	}
	cache := map[string]string{}
	return rewriteMarkdownImages(markdown, func(target string) string {
		path, _, _ := strings.Cut(strings.TrimSpace(target), "#")
		path, _, _ = strings.Cut(path, "?")
		if decoded, err := url.PathUnescape(path); err == nil {
			path = decoded
		}
		if path == "" || strings.Contains(path, ":") || strings.HasPrefix(path, "/") || strings.HasPrefix(path, `\`) {
			return ""
		}
		path = filepath.Join(mdDir, filepath.FromSlash(path))
		if uri, ok := cache[path]; ok {
			return uri
		}
		cache[path] = ""
		if _, mime, ok := store.NormalizeMediaExt(filepath.Ext(path)); !ok || !strings.HasPrefix(mime, "image/") {
			return ""
		}
		info, err := os.Stat(path)
		if err != nil || !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > 20*1024*1024 {
			return ""
		}
		mediaID, _, _, err := st.SaveMediaFromFile(path)
		if err != nil {
			return ""
		}
		cache[path] = "dmplan-media://" + mediaID
		return cache[path]
	})
}

var (
	imageQuote      = regexp.MustCompile(`^(?: {0,3}>[ \t]?)*`)
	imageHeading    = regexp.MustCompile(`^ {0,3}#{1,6}(?:[ \t]|$)`)
	imageFence      = regexp.MustCompile("^ {0,3}(?:(?:[-+*]|[0-9]{1,9}[.)])[ \\t]+)?(`{3,}|~{3,})(.*)$")
	ticksOrBlank    = regexp.MustCompile("`+|\\r?\\n[ \\t]*\\r?\\n")
	imageDefinition = regexp.MustCompile(`^ {0,3}\[([^\[\]\r\n]+)\]:[ \t]*(.+)$`)
	imageLabel      = regexp.MustCompile(`^!\[((?:\\.|[^\[\]\\\r\n]|\[[^\[\]\r\n]*\])*)\](?:\[([^\]\r\n]*)\])?`)
	imageTitle      = regexp.MustCompile(`[ \t]+(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\([^()]*\))$`)
	imageEscapes    = strings.NewReplacer(`\(`, "(", `\)`, ")", `\ `, " ")
	imageTag        = regexp.MustCompile(`(?i)^<(?:image|img)\s(?:[^<>"']|"[^"]*"|'[^']*')*>`)
	imageAttribute  = regexp.MustCompile(`\s([\w:-]+)\s*=\s*(?:("[^"]*"|'[^']*')|\{\s*("[^"]*"|'[^']*'|` + "`[^`]*`" + `)\s*\})`)
	htmlExample     = regexp.MustCompile(`(?is)^(?:<!--.*?-->|<pre\b[^>]*>.*?</pre\s*>|<code\b[^>]*>.*?</code\s*>)`)
)

func imageLabelKey(label string) string {
	return strings.ToLower(strings.Join(strings.Fields(label), " "))
}

// Keep block boundaries in sync with markdownCodeRanges in src/core/markdownSyntax.ts.
type markdownCodeBlock struct {
	fence     string
	quotes    int
	canIndent bool
}

func (b *markdownCodeBlock) skip(line string) bool {
	prefix := imageQuote.FindString(line)
	quotes := strings.Count(prefix, ">")
	body := line[len(prefix):]
	if quotes < b.quotes {
		b.fence = ""
	}
	if b.fence != "" {
		end := strings.TrimSpace(body)
		if quotes == b.quotes && strings.HasPrefix(end, b.fence) && strings.Trim(end, b.fence[:1]) == "" {
			b.fence, b.canIndent = "", true
		}
		return true
	}
	canIndent := b.canIndent || b.quotes != quotes
	b.quotes = quotes
	if canIndent && (strings.HasPrefix(body, "    ") || strings.HasPrefix(body, "\t")) {
		b.canIndent = true
		return true
	}
	b.canIndent = strings.TrimSpace(body) == "" || imageHeading.MatchString(body)
	if m := imageFence.FindStringSubmatch(body); m != nil && (m[1][0] == '~' || !strings.Contains(m[2], "`")) {
		b.fence, b.quotes = m[1], quotes
		return true
	}
	return false
}

// Markdown offsets cover the destination in parentheses, the reference suffix
// or an insertion point for a shortcut reference. HTML offsets cover src only.
type imageUse struct {
	start, end int
	ref        string
	html       bool
}

// Collect source offsets first so forward references work across sections.
func scanMarkdownImages(md string) ([]imageUse, map[string]string) {
	var uses []imageUse
	definitions := map[string]string{}
	block := markdownCodeBlock{canIndent: true}
	for i := 0; i < len(md); {
		if i == 0 || md[i-1] == '\n' {
			line, _, _ := strings.Cut(md[i:], "\n")
			if block.skip(strings.TrimPrefix(line, "\uFEFF")) {
				i += len(line) + 1
				continue
			}
			if m := imageDefinition.FindStringSubmatch(line); m != nil {
				key := imageLabelKey(m[1])
				if _, exists := definitions[key]; !exists {
					definitions[key] = m[2]
				}
				i += len(line) + 1
				continue
			}
		}
		switch md[i] {
		case '\\':
			if i+1 < len(md) && md[i+1] != '\n' {
				i++
			}
		case '`':
			i += inlineCodeLength(md[i:])
			continue
		case '<':
			if m := htmlExample.FindStringIndex(md[i:]); m != nil {
				i += m[1]
				continue
			}
			if tag := imageTag.FindString(md[i:]); tag != "" {
				for _, attr := range imageAttribute.FindAllStringSubmatchIndex(tag, -1) {
					if strings.EqualFold(tag[attr[2]:attr[3]], "src") {
						start, end := attr[4], attr[5]
						if start < 0 { // Static JSX expression, e.g. src={"./path.svg"}.
							start, end = attr[6], attr[7]
						}
						uses = append(uses, imageUse{start: i + start + 1, end: i + end - 1, html: true})
						break
					}
				}
				i += len(tag)
				continue
			}
		case '!':
			if m := imageLabel.FindStringSubmatchIndex(md[i:]); m != nil {
				begin, end := i+m[3]+1, i+m[1]
				if end == begin && end < len(md) && md[end] == '(' {
					if n := imageDestinationEnd(md[end+1:]); n >= 0 {
						uses = append(uses, imageUse{start: begin, end: end + n + 2})
						i = end + n + 2
						continue
					}
				} else {
					label := md[i+m[2] : i+m[3]]
					if m[5] > m[4] {
						label = md[i+m[4] : i+m[5]]
					}
					if key := imageLabelKey(label); key != "" {
						uses = append(uses, imageUse{start: begin, end: end, ref: key})
					}
				}
				i = end
				continue
			}
		}
		i++
	}
	return uses, definitions
}

// Expand image uses, not definitions, since ordinary links may share their labels.
func rewriteMarkdownImages(md string, resolve func(string) string) string {
	uses, definitions := scanMarkdownImages(md)
	var out strings.Builder
	last := 0
	for _, u := range uses {
		target := md[u.start:u.end]
		var title string
		if !u.html {
			if u.ref != "" {
				if target = definitions[u.ref]; target == "" {
					continue
				}
			} else {
				target = target[1 : len(target)-1]
			}
			target = strings.TrimSpace(target)
			title = imageTitle.FindString(target)
			target = strings.TrimSuffix(target, title)
			if strings.HasPrefix(target, "<") && strings.HasSuffix(target, ">") {
				target = target[1 : len(target)-1]
			}
			target = imageEscapes.Replace(target)
		}
		if uri := resolve(html.UnescapeString(target)); uri != "" {
			out.WriteString(md[last:u.start])
			if !u.html {
				uri = "(" + uri + title + ")"
			}
			out.WriteString(uri)
			last = u.end
		}
	}
	if last == 0 {
		return md
	}
	out.WriteString(md[last:])
	return out.String()
}

// Backtick runs of different lengths are literal inside a code span.
func inlineCodeLength(s string) int {
	width := len(s) - len(strings.TrimLeft(s, "`"))
	for i := width; i < len(s); {
		run := ticksOrBlank.FindStringIndex(s[i:])
		if run == nil || s[i+run[0]] != '`' {
			break
		}
		i += run[1]
		if width == run[1]-run[0] {
			return i
		}
	}
	return width
}

// Find the closing ')' outside the path's balanced parentheses or quoted title.
func imageDestinationEnd(s string) int {
	var quote byte
	depth := 0
	for i := 0; i < len(s) && s[i] != '\n'; i++ {
		if s[i] == '\\' {
			i++
		} else if quote != 0 {
			if s[i] == quote {
				quote = 0
			}
		} else if s[i] == '<' && i == 0 {
			quote = '>'
		} else if (s[i] == '"' || s[i] == '\'') && i > 0 && (s[i-1] == ' ' || s[i-1] == '\t') {
			quote = s[i]
		} else if s[i] == '(' {
			depth++
		} else if s[i] == ')' {
			if depth == 0 {
				return i
			}
			depth--
		}
	}
	return -1
}
