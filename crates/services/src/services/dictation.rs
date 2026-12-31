//! Voice dictation: speech to text on this machine with NVIDIA Parakeet
//! (TDT 0.6b v3, int8). The audio never leaves the computer; the only network
//! access is the one-time model download, which the user starts.

use std::{path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use thiserror::Error;
use tokio::io::AsyncWriteExt;
use ts_rs::TS;

/// ONNX Runtime ships prebuilt for the desktop targets. Its Linux build needs
/// a newer glibc than our Docker image has, so the engine is left out there.
const SUPPORTED: bool = cfg!(any(target_os = "windows", target_os = "macos"));

pub const SAMPLE_RATE: usize = 16_000;
/// The model takes up to ~6.5 minutes at once; the UI stops at 5.
pub const MAX_SAMPLES: usize = SAMPLE_RATE * 60 * 6;

// Pinned revision: the hashes below belong to it.
const MODEL_URL: &str = "https://huggingface.co/istupakov/parakeet-tdt-0.6b-v3-onnx/resolve/14bad591109f9512ad41f964d38c55b3c5d4a67e";

/// (name, bytes, sha256)
const MODEL_FILES: [(&str, u64, &str); 4] = [
    (
        "encoder-model.int8.onnx",
        636_386_400,
        "9aae7296cc0207f48dab8f983a8a359ec21cf7bdc224d0e70af1a817681cc441",
    ),
    (
        "decoder_joint-model.int8.onnx",
        23_543_873,
        "4a4a463225c6fb65618ce2d26b4a38e825a372a170b7dcbc1cd23a3e6d6dc5b0",
    ),
    (
        "nemo128.onnx",
        138_778,
        "52a876971ab68a567d3654ae5790234601146ca2808381204e00fdc5b99a3c07",
    ),
    (
        "vocab.txt",
        93_939,
        "d58544679ea4bc6ac563d1f545eb7d474bd6cfa467f0a6e2c1dc1c7d37e3c35d",
    ),
];

#[derive(Debug, Error)]
pub enum DictationError {
    #[error("Dictation is not available on this system")]
    Unsupported,
    #[error("The dictation model is not downloaded")]
    ModelMissing,
    #[error("Invalid audio: {0}")]
    InvalidAudio(&'static str),
    #[error("Transcription failed: {0}")]
    Engine(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, TS)]
#[serde(rename_all = "snake_case")]
#[ts(rename_all = "snake_case")]
pub enum DictationModelState {
    Unsupported,
    Missing,
    Downloading,
    Failed,
    Ready,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct DictationStatus {
    pub state: DictationModelState,
    #[ts(type = "number")]
    pub downloaded_bytes: u64,
    #[ts(type = "number")]
    pub total_bytes: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, TS)]
pub struct DictationTranscript {
    pub text: String,
}

#[derive(Default)]
struct Download {
    running: bool,
    failed: bool,
    bytes: u64,
}

static DOWNLOAD: Mutex<Download> = Mutex::new(Download {
    running: false,
    failed: false,
    bytes: 0,
});

fn download_state() -> std::sync::MutexGuard<'static, Download> {
    DOWNLOAD.lock().unwrap_or_else(|e| e.into_inner())
}

fn model_dir() -> PathBuf {
    utils::assets::asset_dir().join("models/parakeet-tdt-0.6b-v3-int8")
}

/// Files only get their final name once their hash matched, so the size is
/// enough here.
fn is_downloaded(name: &str, size: u64) -> bool {
    std::fs::metadata(model_dir().join(name)).is_ok_and(|m| m.len() == size)
}

pub fn status() -> DictationStatus {
    let download = download_state();
    let ready = MODEL_FILES
        .iter()
        .all(|(n, size, _)| is_downloaded(n, *size));
    let state = if !SUPPORTED {
        DictationModelState::Unsupported
    } else if download.running {
        DictationModelState::Downloading
    } else if ready {
        DictationModelState::Ready
    } else if download.failed {
        DictationModelState::Failed
    } else {
        DictationModelState::Missing
    };
    DictationStatus {
        state,
        downloaded_bytes: download.bytes,
        total_bytes: MODEL_FILES.iter().map(|(_, size, _)| size).sum(),
    }
}

/// Starts the model download in the background; a no-op while one is running
/// or when the model is already there.
pub fn start_download() -> Result<DictationStatus, DictationError> {
    match status().state {
        DictationModelState::Unsupported => return Err(DictationError::Unsupported),
        DictationModelState::Ready => return Ok(status()),
        _ => {}
    }
    {
        let mut download = download_state();
        if !download.running {
            *download = Download {
                running: true,
                ..Default::default()
            };
            tokio::spawn(async {
                let result = download_model().await;
                if let Err(e) = &result {
                    tracing::error!("Dictation model download failed: {e:#}");
                }
                let mut download = download_state();
                download.running = false;
                download.failed = result.is_err();
            });
        }
    }
    Ok(status())
}

async fn download_model() -> anyhow::Result<()> {
    let dir = model_dir();
    tokio::fs::create_dir_all(&dir).await?;
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(20))
        .read_timeout(std::time::Duration::from_secs(60))
        .build()?;

    for (name, size, sha256) in MODEL_FILES {
        if is_downloaded(name, size) {
            download_state().bytes += size;
            continue;
        }
        let part = dir.join(format!("{name}.part"));
        let mut file = tokio::fs::File::create(&part).await?;
        let mut response = client
            .get(format!("{MODEL_URL}/{name}"))
            .send()
            .await?
            .error_for_status()?;
        let mut hasher = Sha256::new();
        let mut received = 0u64;
        while let Some(chunk) = response.chunk().await? {
            received += chunk.len() as u64;
            anyhow::ensure!(received <= size, "{name} is larger than expected");
            hasher.update(&chunk);
            file.write_all(&chunk).await?;
            download_state().bytes += chunk.len() as u64;
        }
        file.flush().await?;
        drop(file);
        if format!("{:x}", hasher.finalize()) != sha256 {
            let _ = tokio::fs::remove_file(&part).await;
            anyhow::bail!("{name} does not match its expected hash");
        }
        tokio::fs::rename(&part, dir.join(name)).await?;
    }
    Ok(())
}

/// Little-endian f32 samples, 16 kHz mono.
pub fn parse_samples(bytes: &[u8]) -> Result<Vec<f32>, DictationError> {
    let (chunks, rest) = bytes.as_chunks::<4>();
    if chunks.is_empty() || !rest.is_empty() {
        return Err(DictationError::InvalidAudio("not 32-bit samples"));
    }
    if chunks.len() > MAX_SAMPLES {
        return Err(DictationError::InvalidAudio("too long"));
    }
    let samples: Vec<f32> = chunks.iter().map(|c| f32::from_le_bytes(*c)).collect();
    if !samples.iter().all(|s| s.is_finite()) {
        return Err(DictationError::InvalidAudio("not finite"));
    }
    Ok(samples)
}

pub async fn transcribe(samples: Vec<f32>) -> Result<String, DictationError> {
    match status().state {
        DictationModelState::Ready => engine::transcribe(samples).await,
        DictationModelState::Unsupported => Err(DictationError::Unsupported),
        _ => Err(DictationError::ModelMissing),
    }
}

#[cfg(any(target_os = "windows", target_os = "macos"))]
mod engine {
    use std::{
        sync::{Mutex, MutexGuard},
        time::{Duration, Instant},
    };

    use transcribe_rs::onnx::{
        Quantization,
        parakeet::{ParakeetModel, ParakeetParams},
    };

    use super::{DictationError, model_dir};

    /// The loaded model takes hundreds of MB, so it only stays in memory for a
    /// while after the last use.
    const KEEP_LOADED: Duration = Duration::from_secs(5 * 60);

    static MODEL: Mutex<Option<(ParakeetModel, Instant)>> = Mutex::new(None);

    fn lock() -> MutexGuard<'static, Option<(ParakeetModel, Instant)>> {
        MODEL.lock().unwrap_or_else(|e| e.into_inner())
    }

    pub async fn transcribe(samples: Vec<f32>) -> Result<String, DictationError> {
        let result = tokio::task::spawn_blocking(move || {
            let engine_error =
                |e: transcribe_rs::TranscribeError| DictationError::Engine(e.to_string());
            let mut slot = lock();
            // Taken out while it runs: a panic drops it instead of reusing it.
            let mut model = match slot.take() {
                Some((model, _)) => model,
                None => {
                    ParakeetModel::load(&model_dir(), &Quantization::Int8).map_err(engine_error)?
                }
            };
            let result = model
                .transcribe_with(&samples, &ParakeetParams::default())
                .map_err(engine_error);
            *slot = Some((model, Instant::now()));
            Ok(result?.text.trim().to_string())
        })
        .await
        .map_err(|e| DictationError::Engine(e.to_string()))?;

        tokio::spawn(async {
            tokio::time::sleep(KEEP_LOADED).await;
            let _ = tokio::task::spawn_blocking(|| {
                let mut slot = lock();
                if slot
                    .as_ref()
                    .is_some_and(|(_, used)| used.elapsed() >= KEEP_LOADED)
                {
                    *slot = None;
                }
            })
            .await;
        });
        result
    }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod engine {
    use super::DictationError;

    pub async fn transcribe(_: Vec<f32>) -> Result<String, DictationError> {
        Err(DictationError::Unsupported)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_only_well_formed_audio() {
        let bytes: Vec<u8> = [0.5f32, -1.0]
            .iter()
            .flat_map(|s| s.to_le_bytes())
            .collect();
        assert_eq!(parse_samples(&bytes).unwrap(), vec![0.5, -1.0]);
        assert!(parse_samples(&[]).is_err());
        assert!(parse_samples(&bytes[..5]).is_err());
        assert!(parse_samples(&f32::NAN.to_le_bytes()).is_err());
        assert!(parse_samples(&vec![0; (MAX_SAMPLES + 1) * 4]).is_err());
    }
}
