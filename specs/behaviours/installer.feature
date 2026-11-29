Feature: Installer
  Explicit installation downloads the matching release over HTTPS and publishes it only after every check passes.

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Install fetches the v0.6.0 release for each supported platform
    # Behaviour: MG-INSTALL-01
    Given the machine runs <system> on <machine>
    When the user runs the install command
    Then the <asset> binary is downloaded from the v0.6.0 release
    Examples:
      | system | machine | asset        |
      | Linux  | x86_64  | linux amd64  |
      | Linux  | aarch64 | linux arm64  |
      | Darwin | arm64   | darwin arm64 |
      | Darwin | x86_64  | darwin amd64 |

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Install downloads over HTTPS only with TLS 1.2 or later
    # Behaviour: MG-INSTALL-02
    When the user runs the install command
    Then every request uses HTTPS, including each redirect
    And the connection requires TLS 1.2 or later

  Scenario: Install fetches the binary and its checksum file from the release
    # Behaviour: MG-INSTALL-03
    When the user runs the install command
    Then the release binary and its matching sha256 file are both downloaded

  Scenario: Install accepts a checksum file holding one digest and the asset name
    # Behaviour: MG-INSTALL-04
    Given the release checksum file has one line with a 64-digit hex digest and the asset name
    When the user runs the install command
    Then the installation completes and returns the installed path

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Install refuses a malformed checksum file
    # Behaviour: MG-INSTALL-04
    # Behaviour: MG-ERR-18
    Given the release checksum file has <form>
    When the user runs the install command
    Then a notice reads "media-glance.nvim: could not install: release checksum response is invalid"
    And no binary is published
    Examples:
      | form                                         |
      | two lines                                    |
      | a digest shorter than 64 hex digits          |
      | the name of a different asset                |

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Install refuses a binary whose SHA-256 does not match
    # Behaviour: MG-INSTALL-05
    # Behaviour: MG-ERR-18
    Given the downloaded binary does not match the SHA-256 in the checksum file
    When the user runs the install command
    Then a notice reads "media-glance.nvim: could not install: release checksum does not match"
    And no binary appears in the versioned cache folder

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Install refuses a binary that reports another version or protocol
    # Behaviour: MG-INSTALL-06
    # Behaviour: MG-ERR-19
    Given the downloaded binary reports <reported>
    When the user runs the install command
    Then a notice reads "media-glance.nvim: could not install: release binary has an incompatible version or protocol"
    And no binary appears in the versioned cache folder
    Examples:
      | reported                       |
      | version v0.5.0 and protocol 1  |
      | version v0.6.0 and protocol 2  |

  Scenario: Install publishes a verified binary into the versioned cache
    # Behaviour: MG-INSTALL-07
    # Behaviour: MG-INSTALL-06
    Given the downloaded binary reports version v0.6.0 and protocol 1 and its checksum matches
    When the user runs the install command
    Then the binary appears in the versioned cache folder only after every check has passed
    And the install reports the installed path

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: An install call returns the path or nil with the reason
    # Behaviour: MG-INSTALL-08
    Given <outcome>
    When a Lua caller asks for an install
    Then the call returns <result>
    Examples:
      | outcome                 | result                                       |
      | every check passes      | the installed path and no failure reason     |
      | the download fails      | no path and the failure reason               |

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Open list and close never download a missing binary
    # Behaviour: MG-INSTALL-09
    Given no binary is cached and no binary option is set
    When the user runs the <command> command
    Then no download is started
    And a notice says the binary is unavailable and names the install command and the binary option
    Examples:
      | command            |
      | MediaGlanceOpen    |
      | MediaGlanceList    |
      | MediaGlanceClose   |

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A second install is refused while the lock folder exists
    # Behaviour: MG-INSTALL-10
    # Behaviour: MG-ERR-16
    Given an install lock folder already exists in the versioned cache folder
    When the user runs the install command
    Then a notice says the installation is already locked or unavailable
    And no download is started

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The lock folder is removed after a failed install
    # Behaviour: MG-INSTALL-11
    Given the download of the release binary fails
    When the user runs the install command
    Then no install lock folder remains in the versioned cache folder

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Each download or check step is abandoned after its time limit
    # Behaviour: MG-INSTALL-12
    # Behaviour: MG-INSTALL-13
    Given <step> does not finish
    When <limit> pass
    Then the step is abandoned and the install fails
    Examples:
      | step                                   | limit      |
      | connecting to the release host         | 10 seconds |
      | a complete binary download             | 60 seconds |
      | the version probe of the downloaded binary | 5 seconds  |
      | the checksum command                   | 10 seconds |

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A refused install reports the reason as could not install
    # Behaviour: MG-ERR-12
    # Behaviour: MG-ERR-13
    # Behaviour: MG-ERR-14
    # Behaviour: MG-ERR-15
    Given <condition>
    When the user runs the install command
    Then a notice reads "media-glance.nvim: could not install: <reason>"
    And nothing is downloaded
    Examples:
      | condition                                   | reason                                                 |
      | the cache folder path is relative           | cache directory must be absolute                       |
      | the machine runs FreeBSD on amd64           | unsupported platform: FreeBSD/amd64                    |
      | curl is not on the path                     | curl is required for explicit installation             |
      | neither shasum nor sha256sum is on the path | shasum or sha256sum is required to verify the release  |

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A failed download shows the error text from curl
    # Behaviour: MG-ERR-17
    Given the release download fails and curl reports "The requested URL returned error 404"
    When the user runs the install command
    Then a notice reads "media-glance.nvim: could not install: The requested URL returned error 404"

  # Exemption(e2e): the browser cannot run the installer command; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A failed chmod publish or lock cleanup is reported as could not install
    # Behaviour: MG-ERR-20
    Given <failing step> fails
    When the user runs the install command
    Then a notice starts with "media-glance.nvim: could not install: <message>"
    Examples:
      | failing step                            | message                          |
      | making the downloaded binary executable | could not make binary executable |
      | publishing the binary into the cache    | could not publish binary         |
      | removing the installation lock folder   | could not clean installation lock |
