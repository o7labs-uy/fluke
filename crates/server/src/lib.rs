pub mod error;
pub mod middleware;
pub mod relay_pairing;
pub mod routes;
pub mod runtime;
pub mod startup;

/// The app's version, from the root package.json (see `build.rs`).
pub const APP_VERSION: &str = env!("FLUKE_VERSION");

// #[cfg(not(feature = "cloud"))]
pub type DeploymentImpl = local_deployment::LocalDeployment;
