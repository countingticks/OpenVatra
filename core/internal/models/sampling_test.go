package models

import (
	"math"
	"reflect"
	"strconv"
	"testing"
)

// samp builds a Sampling from temperature, top_k, top_p, min_p; a negative value leaves the field unset.
func samp(temp float64, topK int, topP, minP float64) Sampling {
	var s Sampling
	if temp >= 0 {
		s.Temperature = f64p(temp)
	}
	if topK >= 0 {
		s.TopK = intp(topK)
	}
	if topP >= 0 {
		s.TopP = f64p(topP)
	}
	if minP >= 0 {
		s.MinP = f64p(minP)
	}
	return s
}

func TestModelSamplingFromFileOrFamily(t *testing.T) {
	tests := []struct {
		name  string
		arch  string
		extra []kv
		want  ModelSampling
	}{
		{
			"a file's keys give both sets, float32 rounded",
			"gemma4",
			[]kv{f32KV("general.sampling.temp", 1.0), u32KV("general.sampling.top_k", 64), f32KV("general.sampling.top_p", 0.949999988)},
			ModelSampling{Thinking: samp(1, 64, 0.95, -1), NoThinking: samp(1, 64, 0.95, -1)},
		},
		{
			"the file decides alone",
			"qwen35",
			[]kv{f32KV("general.sampling.temp", 0.5)},
			ModelSampling{Thinking: Sampling{Temperature: f64p(0.5)}, NoThinking: Sampling{Temperature: f64p(0.5)}},
		},
		{"qwen3 row", "qwen3", nil, ModelSampling{Thinking: samp(0.6, 20, 0.95, 0), NoThinking: samp(0.7, 20, 0.8, 0)}},
		{"qwen35moe row", "qwen35moe", nil, ModelSampling{Thinking: samp(1, 20, 0.95, 0), NoThinking: samp(0.7, 20, 0.8, 0)}},
		{"gpt-oss row", "gpt-oss", nil, ModelSampling{Thinking: samp(1, -1, 1, -1), NoThinking: samp(1, -1, 1, -1)}},
		{"unknown family", "llama", nil, ModelSampling{}},
		{
			"unusable values are ignored and the table applies",
			"qwen3",
			[]kv{f32KV("general.sampling.min_p", -0.1), strKV("general.sampling.temp", "0.5"), f32KV("general.sampling.top_p", float32(math.NaN()))},
			ModelSampling{Thinking: samp(0.6, 20, 0.95, 0), NoThinking: samp(0.7, 20, 0.8, 0)},
		},
		{
			"keys core does not read are skipped",
			"qwen3",
			[]kv{u32KV("general.sampling.mirostat", 2)},
			ModelSampling{Thinking: samp(0.6, 20, 0.95, 0), NoThinking: samp(0.7, 20, 0.8, 0)},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			m := discoverOne(t, buildFile(3, archKeys(tt.arch, 4, tt.extra...), nil, 0))
			if !reflect.DeepEqual(m.Sampling, tt.want) {
				t.Fatalf("Sampling = %s, want %s", dump(m.Sampling), dump(tt.want))
			}
		})
	}
}

func dump(m ModelSampling) string {
	one := func(s Sampling) string {
		out := "{"
		if s.Temperature != nil {
			out += " temp=" + ftoa(*s.Temperature)
		}
		if s.TopK != nil {
			out += " top_k=" + ftoa(float64(*s.TopK))
		}
		if s.TopP != nil {
			out += " top_p=" + ftoa(*s.TopP)
		}
		if s.MinP != nil {
			out += " min_p=" + ftoa(*s.MinP)
		}
		if s.RepeatPenalty != nil {
			out += " rep=" + ftoa(*s.RepeatPenalty)
		}
		return out + " }"
	}
	return "thinking" + one(m.Thinking) + " noThinking" + one(m.NoThinking)
}

func ftoa(v float64) string { return strconv.FormatFloat(v, 'g', -1, 64) }
