# Framevoice implementation and evaluation

Framevoice implements the four phases of the real-time multimodal voice-agent challenge using **the free tier of the Google Gemini Developer API**. The submitted hosted benchmark completed all three two-question conversations. It delivered six spoken answers, including one after an automatic retry. It missed both timing targets: median time to first audio was **750 ms**, and median interruption acknowledgment was **258 ms** across two observed interruptions. [Raw benchmark data](results/live.json)

## System design

The Chrome client owns microphone capture, webcam sampling, and playback. A Node.js server maintains a WebSocket to the browser and a separate authenticated WebSocket to Gemini Live. The default model, `gemini-3.1-flash-live-preview`, performs visual reasoning and generates speech in the same session. Microphone capture continues while the assistant speaks. [Gemini Live capabilities](https://ai.google.dev/gemini-api/docs/live-guide) · [Gemini API pricing](https://ai.google.dev/gemini-api/docs/pricing)

| Challenge phase | Implementation |
|---|---|
| **1. Streaming ingestion and voice detection** | A browser AudioWorklet produces 20 ms packets of 24 kHz mono PCM. In Automatic mode, the server forwards continuous audio to Gemini’s voice detector. A local energy detector also identifies pauses. After roughly 320 ms of sustained quiet, the client can request an audio flush to help finalize the question. Click to talk supplies explicit start and end events. |
| **2. Dynamic visual buffering** | The client samples the camera five times per second and compares a 24 × 16 thumbnail to the last forwarded image. It selects a frame when at least 2.5% of the thumbnail pixels change sufficiently, with a 400 ms minimum interval and a five-second refresh for static scenes. Only selected frames are encoded as 640 × 360 JPEGs. Gemini uses sliding-window compression for session context. |
| **3. Streaming inference and speech** | The server forwards Gemini’s audio chunks and transcript updates as they arrive. The browser schedules 24 kHz PCM playback with a 60 ms lead when starting or recovering from a gap. If a detected question receives no response for five seconds, Automatic can resend up to 15 seconds of buffered input once. A new question, an incoming answer, or Stop cancels pending recovery. |
| **4. Interruption handling** | In Automatic mode, Gemini detects overlapping user speech and signals an interruption. The browser stops scheduled audio and clears the playback queue. In Click-to-talk mode, the user starts the interruption explicitly. Turn identifiers keep replies and measurements associated with the appropriate turn. |

## Benchmark method

Three independent Automatic sessions ran against hosted Gemini. In each session the browser displayed a red card and played “What color is the card?” When the first response audio arrived, the card changed to blue and the browser scheduled “What changed?” 650 ms later. This repeatable input gave each spoken question a known onset and endpoint and gave each visual answer a known reference. The demo captures the first run, including the model’s uncertainty. [Demo video](results/live-demo.webm)

**Time to first audio byte (TTFAB)** spans the scheduled end of the user recording to browser receipt of the first message containing response audio. It includes turn detection, transport, and model latency. The raw data records scheduled playback start separately. **Interruption latency** starts at the onset of the second recording. The browser timestamps receipt of Gemini’s interruption acknowledgment and issuance of its own playback stop command. Measuring when sound physically stops at a speaker would require acoustic loopback.

## Results

| Hosted measurement | Samples | Median | p95 | Target met |
|---|---:|---:|---:|---:|
| End of question to first audio | 6 of 6 | 750 ms | 7,033 ms | 0 of 6 under 500 ms |
| Interruption onset to playback stop command | 2 of 3 | 258 ms | 272 ms | 0 of 2 within 150 ms |
| Interruption onset to cancellation acknowledgment | 2 of 3 | 258 ms | 272 ms | 0 of 2 within 150 ms |

| Run | First question TTFAB | Follow-up TTFAB | Visual answers | Frames forwarded / sampled |
|---|---:|---:|---|---:|
| 1 | 1,600 ms | 668 ms | Expressed uncertainty on both turns | 2 / 33 |
| 2 | 621 ms | 832 ms | Identified red, then blue | 2 / 24 |
| 3 | 562 ms | 7,033 ms | Identified red, then blue after one retry | 3 / 60 |

The frame filter forwarded **7 of 117 sampled frames (6.0%)**. That measures the reduction in images sent to Gemini. Token usage and compute savings were not measured directly. In runs 2 and 3 the model identified the current color on both turns. The scoring rule also required the answer to “What changed?” to describe the transition from red to blue. Both follow-ups named only blue, so **2 of 6 answers passed the strict transcript check**. [Transcripts and frame counts](results/live.json)

Run 3 produced both answers but no interruption timing sample. The table reports that missing observation in the sample count. The 7,033 ms follow-up includes the five-second retry wait. With six first-audio observations and two interruption observations, nearest-rank p95 is the maximum in each group.

## Verification and limits

Unit and Chrome regression tests cover frame selection, speech boundaries, interruption handling, retries, session isolation, device cleanup, and microphone permission failures. Later regression tests also covered empty manual turns, new speech during a retry, buffered audio from an earlier reply, and recording failure. The hosted timings above come from the saved benchmark before those later fixes. They were not remeasured during the documentation update.

The three runs demonstrate live multimodal exchanges and the effect of frame filtering on this two-card scene. They leave broader visual accuracy, physical speaker cutoff, and repeatable performance under different network conditions open. The saved benchmark’s overall acceptance result is **failed**. Setup instructions and the exact rerun command are in the [README](README.md).
