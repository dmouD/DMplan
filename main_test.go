package main

import (
	"testing"

	"github.com/egoist/mygo"
)

func TestHandleWillNavigate_SchemeGuard(t *testing.T) {
	t.Run("allows internal URLs without preventing default or opening external", func(t *testing.T) {
		internalURLs := []string{
			"mygo://localhost/",
			"mygo://localhost/assets/index.js",
			"http://mygo.localhost/",
			"http://mygo.localhost/cards?id=1",
			"about:blank",
		}
		for _, rawURL := range internalURLs {
			ev := &mygo.NavigateEvent{URL: rawURL}
			var opened string
			handleWillNavigate(ev, func(target string) {
				opened = target
			})
			if ev.DefaultPrevented() {
				t.Fatalf("internal URL %q should not be prevented", rawURL)
			}
			if opened != "" {
				t.Fatalf("internal URL %q unexpectedly opened external %q", rawURL, opened)
			}
		}
	})

	t.Run("prevents and opens external http/https/mailto URLs", func(t *testing.T) {
		externalURLs := []string{
			"https://example.com/docs",
			"http://example.com/",
			"mailto:support@example.com",
		}
		for _, rawURL := range externalURLs {
			ev := &mygo.NavigateEvent{URL: rawURL}
			var opened string
			handleWillNavigate(ev, func(target string) {
				opened = target
			})
			if !ev.DefaultPrevented() {
				t.Fatalf("external URL %q must call PreventDefault", rawURL)
			}
			if opened != rawURL {
				t.Fatalf("external URL %q opened = %q, want %q", rawURL, opened, rawURL)
			}
		}
	})

	t.Run("prevents unexpected non-internal schemes without opening external", func(t *testing.T) {
		disallowedURLs := []string{
			"file:///C:/Windows/win.ini",
			"ftp://example.com/archive.zip",
			"javascript:alert(1)",
			"data:text/html,<h1>x</h1>",
			"blob:https://example.com/123",
			"://malformed-url",
			"",
		}
		for _, rawURL := range disallowedURLs {
			ev := &mygo.NavigateEvent{URL: rawURL}
			opened := false
			handleWillNavigate(ev, func(string) {
				opened = true
			})
			if !ev.DefaultPrevented() {
				t.Fatalf("disallowed URL %q must call PreventDefault", rawURL)
			}
			if opened {
				t.Fatalf("disallowed URL %q must not invoke OpenExternal", rawURL)
			}
		}
	})
}
