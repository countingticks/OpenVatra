package models

import (
	"encoding/binary"
	"math"
)

// Sampling is one set of a model's default sampling values; nil = no default (the engine's own).
type Sampling struct {
	Temperature   *float64 `json:"temperature,omitempty"`
	TopK          *int     `json:"topK,omitempty"`
	TopP          *float64 `json:"topP,omitempty"`
	MinP          *float64 `json:"minP,omitempty"`
	RepeatPenalty *float64 `json:"repeatPenalty,omitempty"`
}

// ModelSampling is what a chat model answers with by default: Thinking while it thinks, NoThinking when the model
// has no thinking or it is switched off.
type ModelSampling struct {
	Thinking   Sampling `json:"thinking"`
	NoThinking Sampling `json:"noThinking"`
}

// fileSampling holds the general.sampling.* keys a header carried; set says at least one was usable.
type fileSampling struct {
	set bool
	s   Sampling
}

// sampleFloat rounds a header float to 3 decimals (float32 0.949999988 reads as 0.95); false for a negative or NaN value.
func sampleFloat(v float64) (float64, bool) {
	if math.IsNaN(v) || math.IsInf(v, 0) || v < 0 {
		return 0, false
	}
	return math.Round(v*1000) / 1000, true
}

func f64p(v float64) *float64 { return &v }
func intp(v int) *int         { return &v }

// familySampling is the vendor-recommended default sampling of an architecture whose files carry none.
func familySampling(arch string) ModelSampling {
	set := func(t float64, k int, p float64, min *float64) Sampling {
		return Sampling{Temperature: f64p(t), TopK: intp(k), TopP: f64p(p), MinP: min}
	}
	switch arch {
	case "qwen3", "qwen3moe":
		return ModelSampling{Thinking: set(0.6, 20, 0.95, f64p(0)), NoThinking: set(0.7, 20, 0.8, f64p(0))}
	case "qwen35", "qwen35moe":
		return ModelSampling{Thinking: set(1.0, 20, 0.95, f64p(0)), NoThinking: set(0.7, 20, 0.8, f64p(0))}
	case "gemma3", "gemma3n", "gemma4":
		return ModelSampling{
			Thinking:   Sampling{Temperature: f64p(1), TopK: intp(64), TopP: f64p(0.95)},
			NoThinking: Sampling{Temperature: f64p(1), TopK: intp(64), TopP: f64p(0.95)},
		}
	case "gpt-oss":
		return ModelSampling{
			Thinking:   Sampling{Temperature: f64p(1), TopP: f64p(1)},
			NoThinking: Sampling{Temperature: f64p(1), TopP: f64p(1)},
		}
	}
	return ModelSampling{}
}

// samplingOf is the file's own values when it carries any, else its family's row.
func (h header) samplingOf() ModelSampling {
	if h.sampling.set {
		// Separate copies, so a caller that assigns a new pointer to one set can't touch the other.
		return ModelSampling{Thinking: h.sampling.s, NoThinking: h.sampling.s}
	}
	return familySampling(h.architecture)
}

// samplingKey is whether key is one of the five general.sampling.* keys core reads.
func samplingKey(key string) bool {
	switch key {
	case "general.sampling.temp", "general.sampling.top_k", "general.sampling.top_p", "general.sampling.min_p", "general.sampling.penalty_repeat":
		return true
	}
	return false
}

// readSampling reads the value of one samplingKey of type t into s. A value of the wrong type, a negative or a NaN
// counts as absent.
func (g *ggufReader) readSampling(key string, t uint32, s *fileSampling) error {
	if key == "general.sampling.top_k" {
		v, ok, err := g.readInt(t)
		if err != nil || !ok || v < 0 || v > math.MaxInt32 {
			return err
		}
		s.set, s.s.TopK = true, intp(int(v))
		return nil
	}
	var f float64
	switch t {
	case typeFloat32:
		var b [4]byte
		if err := g.read(b[:]); err != nil {
			return err
		}
		f = float64(math.Float32frombits(binary.LittleEndian.Uint32(b[:])))
	case typeFloat64:
		var b [8]byte
		if err := g.read(b[:]); err != nil {
			return err
		}
		f = math.Float64frombits(binary.LittleEndian.Uint64(b[:]))
	default:
		return g.skipValue(t)
	}
	v, ok := sampleFloat(f)
	if !ok {
		return nil
	}
	s.set = true
	switch key {
	case "general.sampling.temp":
		s.s.Temperature = &v
	case "general.sampling.top_p":
		s.s.TopP = &v
	case "general.sampling.min_p":
		s.s.MinP = &v
	case "general.sampling.penalty_repeat":
		s.s.RepeatPenalty = &v
	}
	return nil
}
