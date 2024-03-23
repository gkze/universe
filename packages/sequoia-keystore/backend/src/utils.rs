use std::ops::Deref;
use std::path::Path;
use std::path::PathBuf;
use std::sync::Arc;

use crate::Result;

/// A directory, which is possibly self-destructing.
///
/// References a directory.  The directory may be a permanent
/// directory, or a temporary directory, which is automatically
/// cleaned up when the data structure is dropped.
#[derive(Clone, Debug)]
pub enum Directory {
    Directory(PathBuf),
    TempDir(Arc<tempfile::TempDir>),
}

impl Deref for Directory {
    type Target = Path;

    fn deref(&self) -> &Path {
        match self {
            Directory::Directory(d) => d.as_path(),
            Directory::TempDir(d) => d.path(),
        }
    }
}

impl From<PathBuf> for Directory {
    fn from(pathbuf: PathBuf) -> Directory {
        Directory::Directory(pathbuf)
    }
}

impl From<&Path> for Directory {
    fn from(path: &Path) -> Directory {
        Directory::Directory(path.to_path_buf())
    }
}

impl From<tempfile::TempDir> for Directory {
    fn from(tempdir: tempfile::TempDir) -> Directory {
        Directory::TempDir(Arc::new(tempdir))
    }
}

impl AsRef<Path> for Directory {
    fn as_ref(&self) -> &Path {
        self.deref()
    }
}

impl Directory {
    /// Returns an ephemeral home directory.
    ///
    /// An ephmeral home directory is a temporary directory that is
    /// removed when `self` goes out of scope.
    pub fn ephemeral() -> Result<Self> {
        Ok(Directory::from(
            tempfile::Builder::new().prefix("sq-keystore").tempdir()?))
    }

    /// Returns the home directory in a `PathBuf`.
    pub fn to_path_buf(&self) -> PathBuf {
        self.as_ref().to_path_buf()
    }
}
