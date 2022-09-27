use std::sync::Arc;
use std::sync::Mutex;

use sequoia_openpgp as openpgp;
use openpgp::Result;

use std::path::Path;
use std::path::PathBuf;

use sequoia_keystore_softkeys as softkeys;
use sequoia_keystore_backend::Backend;

/// The Server.
pub struct Server {
    /// Whether we have done an initial scan.
    ///
    /// The first time that the backend is referenced, we
    /// automatically do a scan.
    init: bool,
    home: Option<PathBuf>,
    pub backends: Vec<Box<dyn Backend + Send>>,
}

lazy_static::lazy_static! {
    /// A thread-safe reference to the actual Server singleton.
    pub static ref SERVER: Arc<Mutex<Server>> = {
        Arc::new(Mutex::new(Server {
                init: false,
                home: None,
                backends: Vec::new(),
        }))
    };
}

impl Server {
    /// Initializes the server.
    ///
    /// This may be called at most once.
    ///
    /// `home` is the home directory to use.  If `None`, and the
    /// environment variable `SQHOME` is set, this uses `$SQHOME`.
    /// Otherwise, uses `$HOME/.sq`.  Each backend is initialized with
    /// `.../.sq/keystore/$BACKEND`.
    pub(crate) fn init(&mut self, home: Option<&Path>) -> Result<()> {
        eprintln!("Server::init ({})", self.init);

        if ! self.init {
            let mut backends = Vec::new();

            let mut add = |backend: Result<Box<dyn Backend + Send>>| {
                match backend {
                    Ok(backend) => backends.push(backend),
                    Err(err) => {
                        eprintln!("Failed to initialize backend: {:#}", err);
                    }
                }
            };

            let home = if let Some(home) = home {
                PathBuf::from(home)
            } else if let Ok(home) = std::env::var("SQHOME") {
                PathBuf::from(home)
            } else if let Some(home) = dirs::home_dir() {
                PathBuf::from(home).join(".sq")
            } else {
                return Err(anyhow::anyhow!("Failed get the home directory"));
            };

            let home = home.join("keystore");

            log::info!("Home directory is: {:?}", home);

            add(softkeys::Backend::init(Some(home.clone().join("softkeys")))
                .map(|b| {
                    b as Box<dyn sequoia_keystore_backend::Backend + Send>
                }));

            self.home = Some(home);
            self.backends = backends;
            self.init = true;
        }

        eprintln!("Server::init -> {} backends", self.backends.len());

        Ok(())
    }
}

impl Server {
    pub fn iter(&self)
        -> impl Iterator<Item=&Box<dyn Backend + Send>> + ExactSizeIterator
    {
        self.backends.iter()
    }
}

