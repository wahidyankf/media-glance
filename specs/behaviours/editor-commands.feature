Feature: Editor commands
  The Neovim plugin registers its commands, lets the user pick a running server, and reports failures as notices.

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Setup creates each user command
    # Behaviour: MG-CMD-01
    Given the plugin is loaded in Neovim
    When setup is called
    Then the user command <command> exists
    Examples:
      | command            |
      | MediaGlanceOpen    |
      | MediaGlanceList    |
      | MediaGlanceClose   |
      | MediaGlanceCopy    |
      | MediaCopy          |
      | MediaGlanceInstall |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Running setup again replaces the commands without an error
    # Behaviour: MG-CMD-02
    Given setup has been called once
    When setup is called again
    Then no error is shown
    And the six user commands still exist

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Setup creates no default key mappings
    # Behaviour: MG-CMD-03
    When setup is called
    Then the plugin creates no normal mode key mapping

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Enter confirms the highlighted server in a picker
    # Behaviour: MG-CMD-04
    Given the copy picker lists one running server
    When the user presses Enter on that server
    Then the server url is copied and notified

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Escape cancels a server picker without acting
    # Behaviour: MG-CMD-04
    Given the close picker lists one running server
    When the user presses Escape
    Then the picker closes
    And the server keeps running

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The picker prompt names the action and the Enter and Escape keys
    # Behaviour: MG-CMD-05
    When the user opens the <action> server picker
    Then the prompt reads "<prompt>"
    Examples:
      | action | prompt                                             |
      | open   | Open media server (Enter opens, Esc cancels)       |
      | copy   | Copy media server URL (Enter copies, Esc cancels)  |
      | close  | Close media server (Enter stops, Esc cancels)      |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Picker rows show root, owner process, session label and port
    # Behaviour: MG-CMD-06
    Given this session and another session each run a server for a workspace
    When the user opens the open server picker
    Then this session's row reads "/workspace/notes | owner 1234 [this session] | :57300"
    And the other session's row reads its root, its owner process id and its port without the session label

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: This session's server is listed first, then the others by port
    # Behaviour: MG-CMD-07
    Given three running servers on ports 57302, 57300 and 57301, and this session owns the one on port 57302
    When the user opens the open server picker
    Then the rows are ordered 57302, 57300 and 57301

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A list with no running server says so
    # Behaviour: MG-CMD-08
    Given no server is running
    When the user runs the list command
    Then an information notice reads "media-glance.nvim: no running servers."

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The picker opens the file that was focused before it opened
    # Behaviour: MG-CMD-09
    Given the user is focused on the saved file docs/notes.md in the workspace
    When the user opens the list picker and chooses a server
    Then the browser opens docs/notes.md on that server

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Copy puts the server URL with the focused file in the plus register
    # Behaviour: MG-CMD-10
    Given the user is focused on the saved file docs/notes.md in the workspace
    When the user copies a server URL from the picker
    Then the plus register holds the server url with a file query for docs/notes.md

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Copy notifies the URL at information level even if the clipboard fails
    # Behaviour: MG-CMD-11
    Given the system clipboard <clipboard result>
    When the user copies a server URL from the picker
    Then an information notice shows the server URL
    Examples:
      | clipboard result |
      | accepts the URL  |
      | refuses the URL  |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Copy starts and stops no server
    # Behaviour: MG-CMD-12
    Given a server is running for a workspace
    When the user copies its URL from the picker
    Then the same server still answers
    And no second server process is started

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Closing a chosen server stops it and reports success
    # Behaviour: MG-CMD-13
    Given a running server for a workspace on port 57300
    When the user chooses that server in the close picker and presses Enter
    Then the server stops
    And an information notice reports the workspace root and port 57300 as stopped

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Escape cancels a Telescope server picker in insert and normal mode
    # Behaviour: MG-CMD-14
    Given the Telescope server picker is open in <mode> mode
    When the user presses Escape
    Then the picker closes without acting on any server
    Examples:
      | mode   |
      | insert |
      | normal |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Filtering the server list depends on the picker provider
    # Behaviour: MG-CMD-15
    Given the server picker is provided by <provider>
    When the user types part of a workspace path or a port
    Then the list <result>
    Examples:
      | provider                  | result                              |
      | Telescope ui-select       | narrows to the servers that match   |
      | the native Neovim selector | still shows every server           |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The root callback chooses the workspace the server serves
    # Behaviour: MG-CFG-01
    Given setup was given a root callback that returns a workspace directory
    When the user opens the viewer
    Then the started server serves that workspace directory as its root

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Without a root callback the global working directory is served
    # Behaviour: MG-CFG-01
    # Behaviour: MG-CFG-10
    Given the global working directory is a subdirectory of a Git repository
    And setup was given no root callback
    When the user opens the viewer
    Then the server root is the global working directory and not the repository top

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Reopening an owned server does not call the root callback again
    # Behaviour: MG-CFG-02
    Given the viewer already has an owned server and its root callback was given
    When the user opens the viewer again
    Then the root callback is not called

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The registry defaults to the state folder for media-glance
    # Behaviour: MG-CFG-03
    Given setup was given no state directory
    When the user opens the viewer
    Then the registry record appears in a media-glance folder under the Neovim state folder

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Sessions find each other's servers only through a shared state directory
    # Behaviour: MG-CFG-04
    Given two Neovim sessions use different state directories
    When the first session lists servers
    Then the second session's server does not appear

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Installed binaries go to a versioned folder in the cache folder
    # Behaviour: MG-CFG-05
    Given setup was given no cache directory
    When the user installs the viewer
    Then the binary is placed at media-glance under the v0.6.0 folder in the Neovim cache folder

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Open refuses a binary that is missing or not executable
    # Behaviour: MG-ERR-03
    # Behaviour: MG-CFG-06
    Given <binary condition>
    When the user opens the viewer
    Then a notice says the binary is unavailable and names the install command and the binary option
    And no server is started
    Examples:
      | binary condition                                          |
      | no cached binary exists and no binary option is set       |
      | the binary option names a file that is not executable     |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The binary option replaces the cached executable
    # Behaviour: MG-CFG-06
    Given setup was given a binary option naming an executable file
    When the user opens the viewer
    Then that executable is started as the server

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Installing fills the cache folder even when a binary option is set
    # Behaviour: MG-CFG-07
    Given setup was given a binary option
    When the user installs the viewer
    Then the release binary is placed in the versioned cache folder
    And the binary option path is unchanged

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A second setup call replaces every earlier option
    # Behaviour: MG-CFG-08
    Given setup was given a state directory
    When setup is called again without a state directory and the user opens the viewer
    Then the registry record appears in the default state folder and not the earlier one

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A port option has no effect and servers use ports 57300 to 57399
    # Behaviour: MG-CFG-09
    Given setup was given a port option set to 4321
    When the user opens the viewer
    Then the server listens on a port from 57300 to 57399

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The installer uses sha256sum when shasum is not on the path
    # Behaviour: MG-CFG-11
    Given curl is on the path and sha256sum is on the path but shasum is not
    When the user installs the viewer
    Then the install goes on to download the release

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: No environment variable changes the port, root or registry
    # Behaviour: MG-CFG-12
    Given the environment of Neovim and the viewer holds variables
    When the user opens the viewer
    Then the server port, root and registry follow only the setup options

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: An operation that does not answer in time is abandoned
    # Behaviour: MG-CFG-13
    Given <operation> does not answer
    When <limit> pass
    Then the operation is abandoned
    Examples:
      | operation                                | limit       |
      | the readiness wait for a new server      | 30 seconds  |
      | a list subprocess                        | 10 seconds  |
      | a stop subprocess                        | 10 seconds  |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A failing root callback is reported and no server starts
    # Behaviour: MG-ERR-01
    Given setup was given a root callback that raises an error
    When the user opens the viewer
    Then a notice reads "media-glance.nvim: workspace root callback failed."
    And no server is started

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A workspace root that is missing is reported as unavailable
    # Behaviour: MG-ERR-02
    Given the root callback returns a path that does not exist
    When the user opens the viewer
    Then a notice reads "media-glance.nvim: workspace root is unavailable."
    And no server is started

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A server that cannot be launched is reported
    # Behaviour: MG-ERR-04
    Given the cached binary cannot be launched
    When the user opens the viewer
    Then a notice reads "media-glance.nvim: could not start the cached server."

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A server not ready within 30 seconds is reported and shut down
    # Behaviour: MG-ERR-05
    Given a started server does not become ready
    When 30 seconds pass
    Then a notice reads "media-glance.nvim: server was not ready within 30 seconds."
    And the server is shut down

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A server ready for another workspace or owner is shut down
    # Behaviour: MG-ERR-06
    Given a started server reports a different root or owner process than this session expects
    When the server reports ready
    Then a notice reads "media-glance.nvim: server readiness has a different workspace or owner."
    And the server is shut down

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: An unexpected server exit is reported with its own error text
    # Behaviour: MG-ERR-07
    Given the running server exits <exit condition>
    When the exit happens
    Then a notice reads "<notice>"
    Examples:
      | exit condition                              | notice                                        |
      | with status 3 and the line bind failed on stderr | media-glance.nvim: server exited: bind failed |
      | with status 3 and nothing on stderr        | media-glance.nvim: server exited: status 3    |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A browser that cannot open is reported with the reason
    # Behaviour: MG-ERR-08
    Given the server is ready and no browser can be opened
    When the server becomes ready
    Then a notice reads "media-glance.nvim: could not open browser" followed by the reason

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A failed or invalid server list is reported
    # Behaviour: MG-ERR-09
    Given the list command <cause>
    When the user opens the list picker
    Then a notice reads "media-glance.nvim: <notice>"
    Examples:
      | cause                                              | notice                                           |
      | fails with the error text registry unreadable      | could not list servers: registry unreadable      |
      | returns a record that fails validation             | server list contained an invalid record.         |

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A failed stop is reported with its reason
    # Behaviour: MG-ERR-10
    Given the stop command fails with the error text "media viewer: refusing to stop unverified server"
    When the user chooses a server in the close picker
    Then a notice reads "media-glance.nvim: could not stop server: media viewer: refusing to stop unverified server"

  # Exemption(e2e): the browser cannot drive a Neovim command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The ownership pipe failure is reported only when both pipe steps fail
    # Behaviour: MG-ERR-11
    Given sending the stop line to the server <send result>
    And closing the server input pipe <close result>
    When shutdown is called
    Then <notice>
    Examples:
      | send result | close result | notice                                                   |
      | works       | fails        | no notice is shown                                       |
      | fails       | fails        | a notice starts with "media-glance.nvim: could not close ownership pipe" |
