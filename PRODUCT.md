# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack
Backend Python (FastAPI) in `serveur/`, running on the PC inside Docker; web UI in TypeScript (React + Vite) in `web/`, built to static files served by the backend; edge agent in Go in `agent/`. Engine on devices: llama.cpp only (chosen as the lightest; no engine comparison).

## Users
Primary: the author (engineering intern working on "Efficient AI": local LLMs on edge SoCs) and his tutors, who run and compare LLMs on edge devices (Raspberry Pi 3/4/5, Jetson Nano/Orin, other SoCs) from a PC on the same network. Secondary: any developer with edge boards who wants to know what runs, how well, and with which settings. Users know quantization, KV cache, context, tokens/s; they want honest numbers and the smartest settings proposed automatically, editable.

## Product Purpose
EdgesLab finds, optimizes, runs and measures local LLMs on edge devices. The PC hosts the application and stores all data; each edge only runs a tiny agent (~9 MB RAM measured) so the model gets the memory. Success: pick a model, see per-device compatibility before downloading, accept or edit the automatic optimization (quantization, context, KV cache type, GPU layers, threads, micro-batch), run it, chat and test with live metrics, and compare results in a detailed dashboard.

## Positioning
Optimization grounded in the device itself: the agent detects the hardware (physical cores, GPU and CUDA/Vulkan, glibc, RAM available now), the PC estimates memory with the project's own formulas (KV cache, buffers, calibrated on what llama.cpp really reserves) plus what llama.cpp really reserves, proposes settings per objective (fastest, least memory, least energy, balanced), and then measures to confirm. Heavy work (quantizing new versions, measuring quality by perplexity) runs on the PC, never on the edges.

## Operating Context
- PC (Linux laptop, 14 GB RAM) runs Docker; EdgesLab is opened through its desktop app (or a browser on the PC).
- Edges: Raspberry Pi 3 (905 MB RAM, Debian 13, has a desktop), Jetson Nano (3.9 GB, L4T R32, CUDA 10.2, behind the Pi on Ethernet). Devices are lent by the tutor, who allows changing their configuration; the author's PC is personal: never open anything on it.
- Connection V1: the PC calls each edge over SSH (port 22 already there); no port opened on the PC. Same LAN, or behind another device (SSH through the gateway). No Tailscale/Headscale in V1.
- Model source: Hugging Face GGUF; the PC downloads once and sends to devices.

## Capabilities and Constraints
- Screens: Home (edge states: working, done, idle, offline; resume last chat), Models (curated "recommended for edges", categories text / image understanding / embeddings, HF search, detailed model page with long description and per-device compatibility per quantized version), Devices (list, device sheet, live health, history, on-demand screen sharing, add device in a stepped dialog (address, SSH fingerprint, hardware detection, inference engine choice tried on the device)), Run (automatic settings proposal per objective, editable with instant recalculation, then chat with live metrics), Tests (quick, general, 7 targeted: long context, memory limit, heat/throttling, GPU layers, startup, energy, quantization; background tasks always reattachable from the device), Dashboard (simple + Advanced).
- No user accounts (tutor: not needed now). PDF report of the tests (dashboard button).
- Desktop app (Tauri, `bureau/`): starts the server when opened, stops it when closed; asks what to do if a task is still running. The server container runs without root, read-only, with no capabilities.
- French and English switch; light and dark switch, like known apps.
- The PC is not shown as an execution device (local AI on edges only).
- Undecided / later (V2): load balancing a model across edges (llama.cpp RPC), smart model-search assistant, precise fault diagnosis, speech (whisper.cpp) and image generation (stable-diffusion.cpp), PDF report, remote devices via Headscale.

## Brand Commitments
Name: EdgesLab ("Edges Lab"). No emojis anywhere. Modern look: Windows 11 Fluent (Mica, acrylic, accent bar), in the family of T3 Code, Grok Bot and OpenMausBot (user-pinned). Technical terms kept next to plain words.

## Evidence on Hand
- Curated model data with exact sizes and parameter counts: `serveur/edgeslab/donnees/selection.json` (read from Hugging Face).
- Measured on the PC test agent (i7-8650U, Qwen2.5-0.5B Q4_K_M): 11.2 tok/s writing with 4 threads vs 3.5 tok/s with 8 (hyperthreads); agent RSS ~9 MB.
- No measurements yet on the Pi or the Jetson: none may be invented. Estimated values are marked "≈", measured ones are labeled measured.

## Product Principles
1. The app proposes, the user decides: every automatic value is visible, explained, and editable.
2. Honest numbers: exact when read, "≈" when estimated, measured when measured; estimate and measurement side by side.
3. Efficiency first: every screen answers "how much memory, how fast, how much energy".
4. Nothing is lost: background work always reattaches when you come back to the device.
5. Edges stay light: heavy work happens on the PC.
