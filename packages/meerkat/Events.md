# Event catalog

The [catalog tests](Tests/MeerkatKitTests/ObservationCatalogTests.swift)
check these tables against the [event definitions](Sources/MeerkatKit/Events).
A rule can subscribe to an event only within its observation grant.

| Family                | Events                                                                                                                                                            | Mechanism                                                |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| Memory and CPU        | `memory.pressure`, `memory.sample`, `cpu.sample`                                                                                                                  | Pressure notifications and host statistics               |
| Throughput            | `disk.sample`, `network.sample`, `network.flows`                                                                                                                  | Storage counters, interface counters and flow statistics |
| Processes             | `process.spawned`, `process.exited`, `process.exec`, `process.hot`, `process.top`, `process.list`, `process.sample`                                               | Process notifications and resource sampling              |
| Files                 | `fs.change`, `fs.churn`                                                                                                                                           | File system events                                       |
| Volumes               | `volume.mounted`, `volume.willUnmount`, `volume.unmounted`, `volume.renamed`, `volume.space`, `disk.appeared`, `disk.disappeared`                                 | Workspace and disk notifications                         |
| Energy                | `power.source`, `power.lowPowerMode`, `power.sleep`, `power.willPowerOff`, `thermal.state`, `thermal.pressure`, `power.assertions`, `power.lid`, `battery.sample` | Power notifications and battery sampling                 |
| Displays and sessions | `display.sleep`, `display.reconfigured`, `display.topology`, `session.active`, `session.lock`, `session.screensaver`, `session.logins`                            | Display callbacks and session notifications              |
| Applications          | `app.launched`, `app.terminated`, `app.activated`, `app.deactivated`, `app.hidden`, `app.unhidden`, `space.changed`, `window.focused`                             | Workspace and accessibility observers                    |
| Networking            | `network.path`, `network.configuration`, `network.hostname`, `network.link`, `network.wifi`                                                                       | Path and configuration observers                         |
| Media                 | `audio.defaultDevice`, `audio.devices`, `audio.inUse`, `audio.volume`, `camera.inUse`                                                                             | Device property listeners                                |
| Peripherals           | `usb.attached`, `usb.detached`, `hid.attached`, `hid.detached`, `bluetooth.devices`                                                                               | Device matching and connection notifications             |
| Clock                 | `time.clockSet`, `time.zone`, `time.dayChanged`, `timer`                                                                                                          | Timers and clock notifications                           |
| Interaction           | `input.source`, `input.idle`, `input.activity`, `appearance.theme`, `accessibility.display`, `locale.changed`, `pasteboard.changed`                               | Settings observers, activity counters and change polling |
| System                | `darwin.notification`, `distributed.notification`, `iokit.attached`, `iokit.detached`, `log.entry`                                                                | Named notifications, device matching and log streams     |
| Rules                 | `meerkat.rule`, `meerkat.dropped`, `meerkat.notification`                                                                                                         | Rule engine and notification responses                   |

For `battery.sample`, the presence of a battery controller does not guarantee
an installed battery. The [power source](Sources/MeerkatKit/Events/Families/PowerManagement.swift)
rejects a subscription when the controller reports no battery. If the
installation flag is absent, missing measurements stay optional.

## Observation grants

| Observation | Kinds                                                                                                                                                                                                                                                                                   | Grant                             | Checked                                                      |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------ |
| `paths`     | `fs.change`, `fs.churn`                                                                                                                                                                                                                                                                 | `fs.read` for the watched paths   | At load and when the watched scope changes                   |
| `processes` | Process and application events                                                                                                                                                                                                                                                          | `process.observe`                 | At load and when filtering process data                      |
| `named`     | `network.flows`, `window.focused`, `input.activity`, `pasteboard.changed`, `camera.inUse`, `audio.inUse`, `network.wifi`, `bluetooth.devices`, `session.logins`, `log.entry`, `darwin.notification`, `distributed.notification`, `iokit.attached`, `iokit.detached`, `power.assertions` | Explicit entry in `observe.allow` | At load                                                      |
| `open`      | Remaining events                                                                                                                                                                                                                                                                        | No observation grant              | The tests exclude process and user identifiers from payloads |
