use serde::ser::SerializeStruct;
use serde::{Serialize, Serializer};

/// Every error a command returns. The UI shows `message` as the headline and
/// `detail` (the causes, when there are any) below it.
#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("{0} is not a larp build")]
    NotABuild(String),
    #[error("That build is no longer in the list")]
    UnknownBuild,
    #[error("This build is already running")]
    AlreadyRunning,
    #[error("This build is not running")]
    NotRunning,
    #[error("Stop this build first")]
    StillRunning,
    #[error("{0} is running with the same saves folder")]
    SavesInUse(String),
    #[error("Both builds already use the same saves folder")]
    SameSavesFolder,
    #[error("There are no earlier settings to go back to")]
    NothingToRevert,
    #[error("No game folder is set")]
    NoGame,
    #[error("The game was not found in {0}")]
    GameNotInFolder(String),
    #[error("The game path does not exist: {0}")]
    GamePathMissing(String),
    #[error("This build has no linux/{0}")]
    NoLinuxScript(String),
    #[error("This build has no larp.exe")]
    NoLarpExe,
    #[error("The quotes in {what} are not closed")]
    UnclosedQuotes { what: &'static str, text: String },
    #[error("Setup is only for Linux")]
    SetupIsLinuxOnly,
    #[error("{0} already exists")]
    AlreadyExists(String),
    #[error("{0} holds no larp build")]
    ZipNotABuild(String),
    #[error("Choose where to put builds")]
    NoImportFolder,
    #[error("This build cannot be deleted: {0}")]
    CannotDelete(String),
    #[error("The folder could not be moved to the trash")]
    TrashFailed(String),
    #[error("That share code can't be used: {0}")]
    BadShareCode(String),
    #[error("Those saved settings are no longer there")]
    UnknownProfile,
    #[error("Give the settings a name")]
    NoProfileName,
    #[error(transparent)]
    Other(#[from] anyhow::Error),
}

pub type Result<T, E = Error> = std::result::Result<T, E>;

impl Error {
    fn kind(&self) -> &'static str {
        match self {
            Error::NotABuild(_) => "notABuild",
            Error::UnknownBuild => "unknownBuild",
            Error::AlreadyRunning => "alreadyRunning",
            Error::NotRunning => "notRunning",
            Error::StillRunning => "stillRunning",
            Error::SavesInUse(_) => "savesInUse",
            Error::SameSavesFolder => "sameSavesFolder",
            Error::NothingToRevert => "nothingToRevert",
            Error::NoGame => "noGame",
            Error::GameNotInFolder(_) => "gameNotInFolder",
            Error::GamePathMissing(_) => "gamePathMissing",
            Error::NoLinuxScript(_) => "noLinuxScript",
            Error::NoLarpExe => "noLarpExe",
            Error::UnclosedQuotes { .. } => "unclosedQuotes",
            Error::SetupIsLinuxOnly => "setupIsLinuxOnly",
            Error::AlreadyExists(_) => "alreadyExists",
            Error::ZipNotABuild(_) => "zipNotABuild",
            Error::NoImportFolder => "noImportFolder",
            Error::CannotDelete(_) => "cannotDelete",
            Error::TrashFailed(_) => "trashFailed",
            Error::BadShareCode(_) => "badShareCode",
            Error::UnknownProfile => "unknownProfile",
            Error::NoProfileName => "noProfileName",
            Error::Other(_) => "other",
        }
    }

    /// What to do about it, or the causes behind it.
    fn detail(&self) -> Option<String> {
        Some(match self {
            Error::NotABuild(_) => {
                "Choose the folder that holds bin/larp.exe (the folder you unpacked the build into).".into()
            }
            Error::NoGame => "Choose the game's folder under Game in this build's settings, or set the game folder \
                 for all builds in the sidebar (on Linux, LARP_GAME_EXE in linux.env also works)."
                .into(),
            Error::GameNotInFolder(_) => {
                "Choose the folder that holds game_scarlett_master.exe, or the exe itself.".into()
            }
            Error::NoLinuxScript(_) => "Copy the linux folder from the Linux package of the same version \
                 (Copy Linux scripts, on this build's Build tab)."
                .into(),
            Error::SavesInUse(_) => {
                "Two games writing one set of saves at once can lose progress. Stop the other build first.".into()
            }
            Error::ZipNotABuild(_) => "A larp build zip has bin/larp.exe in it. Nothing was unpacked.".into(),
            Error::NoImportFolder => "No builds are listed yet, so there is no folder to put this one beside.".into(),
            Error::TrashFailed(why) => format!("{why}. It can be deleted permanently instead."),
            Error::UnclosedQuotes { text, .. } => format!("Check the quotes in: {text}"),
            Error::Other(e) => {
                let causes: Vec<String> = e.chain().skip(1).map(|c| c.to_string()).collect();
                if causes.is_empty() {
                    return None;
                }
                causes.join(": ")
            }
            _ => return None,
        })
    }
}

impl Serialize for Error {
    fn serialize<S: Serializer>(&self, s: S) -> std::result::Result<S::Ok, S::Error> {
        let mut st = s.serialize_struct("Error", 3)?;
        st.serialize_field("kind", self.kind())?;
        st.serialize_field("message", &self.to_string())?;
        st.serialize_field("detail", &self.detail())?;
        st.end()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use anyhow::Context;

    #[test]
    fn other_errors_show_their_causes_as_detail() {
        let io = std::io::Error::new(std::io::ErrorKind::PermissionDenied, "permission denied");
        let e: Error = Err::<(), _>(io).context("Could not save the build list").unwrap_err().into();
        let v = serde_json::to_value(&e).unwrap();
        assert_eq!(v["message"], "Could not save the build list");
        assert_eq!(v["detail"], "permission denied");
        assert_eq!(v["kind"], "other");
    }
}
