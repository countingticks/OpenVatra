package llamacpp

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"

	"github.com/countingticks/openvatra/core/internal/provider"
)

func TestEmbed(t *testing.T) {
	t.Run("vectors in index order", func(t *testing.T) {
		p, _, _ := newFleet(t, map[string]int{"embed": 2048})
		vecs, err := p.Embed(context.Background(), "ignored", []string{"a", "b", "c"})
		if err != nil || len(vecs) != 3 || vecs[0][0] != 0 || vecs[1][0] != 1 || vecs[2][0] != 2 {
			t.Fatalf("Embed = %v, %v", vecs, err)
		}
	})
	t.Run("no embedding model chosen", func(t *testing.T) {
		p, _, _ := newFleet(t, map[string]int{"embed": 2048})
		p.cfg.EmbeddingModel = func() string { return "" }
		if _, err := p.Embed(context.Background(), "", []string{"a"}); !errors.Is(err, provider.ErrNoEmbeddingModel) {
			t.Fatalf("err = %v", err)
		}
	})
	t.Run("short answer", func(t *testing.T) {
		p, servers, _ := newFleet(t, map[string]int{"embed": 2048})
		servers["embed"].vectors = 1
		_, err := p.Embed(context.Background(), "", []string{"a", "b"})
		if err == nil || err.Error() != "embedding server returned 1 vectors for 2 texts" {
			t.Fatalf("err = %v", err)
		}
	})
	for _, c := range []struct {
		status  int
		refused bool
	}{{400, true}, {500, true}, {503, false}} {
		t.Run(fmt.Sprintf("status %d", c.status), func(t *testing.T) {
			p, servers, _ := newFleet(t, map[string]int{"embed": 2048})
			servers["embed"].status = c.status
			_, err := p.Embed(context.Background(), "", []string{"a"})
			if want := fmt.Sprintf("embedding server answered %d", c.status); err == nil || !strings.Contains(err.Error(), want) {
				t.Fatalf("err = %v, want %q in it", err, want)
			}
			if got := errors.Is(err, provider.ErrEmbedRefused); got != c.refused {
				t.Fatalf("refused = %v, want %v (%v)", got, c.refused, err)
			}
		})
	}
}
