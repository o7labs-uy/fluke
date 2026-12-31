use axum::{
    Router,
    body::Bytes,
    extract::DefaultBodyLimit,
    response::Json as ResponseJson,
    routing::{get, post},
};
use services::services::dictation::{
    self, DictationError, DictationStatus, DictationTranscript, MAX_SAMPLES,
};
use utils::response::ApiResponse;

use crate::{DeploymentImpl, error::ApiError};

fn api_error(e: DictationError) -> ApiError {
    match e {
        DictationError::Engine(_) => ApiError::Io(std::io::Error::other(e)),
        DictationError::Unsupported
        | DictationError::ModelMissing
        | DictationError::InvalidAudio(_) => ApiError::BadRequest(e.to_string()),
    }
}

async fn status() -> ResponseJson<ApiResponse<DictationStatus>> {
    ResponseJson(ApiResponse::success(dictation::status()))
}

async fn download() -> Result<ResponseJson<ApiResponse<DictationStatus>>, ApiError> {
    let status = dictation::start_download().map_err(api_error)?;
    Ok(ResponseJson(ApiResponse::success(status)))
}

/// Body: raw little-endian f32 samples, 16 kHz mono.
async fn transcribe(
    body: Bytes,
) -> Result<ResponseJson<ApiResponse<DictationTranscript>>, ApiError> {
    let samples = dictation::parse_samples(&body).map_err(api_error)?;
    let text = dictation::transcribe(samples).await.map_err(api_error)?;
    Ok(ResponseJson(ApiResponse::success(DictationTranscript {
        text,
    })))
}

pub fn router() -> Router<DeploymentImpl> {
    Router::new()
        .route("/dictation", get(status))
        .route("/dictation/download", post(download))
        .route(
            "/dictation/transcribe",
            post(transcribe).layer(DefaultBodyLimit::max(MAX_SAMPLES * 4)),
        )
}
