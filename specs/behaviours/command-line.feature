Feature: Command line
  The viewer command prints its version, lists and stops running servers, and serves a workspace from a terminal.

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Version prints the version and protocol as JSON
    # Behaviour: MG-CLI-01
    Given the viewer command is installed
    When the user runs the version command with the json flag
    Then the output is a JSON object with version "v0.6.0" and protocol 1
    And the exit status is 0

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Version is refused without the json flag
    # Behaviour: MG-CLI-02
    When the user runs the viewer with "<arguments>"
    Then stderr reads "media viewer: version requires --json"
    And the exit status is 1
    Examples:
      | arguments            |
      | version              |
      | version --json extra |

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: No arguments prints the usage message
    # Behaviour: MG-CLI-03
    When the user runs the viewer with no arguments
    Then stderr reads "media viewer: usage: media-glance serve|list|stop|version"
    And the exit status is 1

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: An unknown subcommand is refused and named
    # Behaviour: MG-CLI-03
    Given an absolute state directory is given
    When the user runs the viewer with the subcommand "frobnicate"
    Then stderr says the command "frobnicate" is unknown
    And the exit status is 1

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Commands other than version need an absolute state directory
    # Behaviour: MG-CLI-04
    When the user runs the viewer with "<arguments>"
    Then stderr says the state directory must be absolute and extra arguments are forbidden
    And the exit status is 1
    Examples:
      | arguments                             |
      | list --state-dir relative/state       |
      | serve --state-dir relative/state      |
      | list --state-dir /var/tmp/state extra |

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A failed command reports its error on stderr and exits with status 1
    # Behaviour: MG-CLI-05
    When the user runs the viewer with "<arguments>"
    Then stderr reads "media viewer: <message>"
    And the exit status is 1
    Examples:
      | arguments                                               | message                                  |
      | version                                                 | version requires --json                  |
      | stop --state-dir /var/tmp/state --instance not-an-id    | instance must be a valid server identity |

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: List prints the verified servers as JSON sorted by port
    # Behaviour: MG-CLI-06
    Given two running servers share a state directory, one on port 57305 and one on port 57301
    When the user runs list on that state directory
    Then the output is a JSON object with type "list" and version 1
    And its servers are in port order, 57301 first and 57305 second
    And each server record has a url field and no separate token field

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: List leaves out a server that fails its authenticated probe
    # Behaviour: MG-CLI-07
    Given the state directory holds two records
    And the server of one record answers its authenticated probe
    And the server of the other record does not answer it
    When the user runs list on that state directory
    Then only the answering server appears in the servers list

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Stop refuses a malformed instance identity
    # Behaviour: MG-CLI-08
    When the user runs stop with the instance "not-a-valid-identity"
    Then stderr reads "media viewer: instance must be a valid server identity"
    And the exit status is 1

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Stop refuses a server that fails its authenticated probe
    # Behaviour: MG-CLI-08
    Given the state directory holds a record whose server does not answer its authenticated probe
    When the user runs stop with that record's instance
    Then stderr says the server was refused as unverified
    And the exit status is 1

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Stop prints a stopped record for the instance
    # Behaviour: MG-CLI-09
    Given a verified running server
    When the user runs stop with its instance
    Then the output is a JSON object with type "stopped", version 1, and that instance
    And the server no longer answers

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Serve refuses a relative root or an owner process below 1
    # Behaviour: MG-CLI-10
    When the user runs serve with "<arguments>"
    Then stderr reads "media viewer: serve requires absolute root and a positive owner-pid"
    And the exit status is 1
    Examples:
      | arguments                                                         |
      | --root relative/workspace --owner-pid 4242 --state-dir /var/tmp/state |
      | --root /var/tmp/workspace --owner-pid 0 --state-dir /var/tmp/state    |

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Serve refuses a root that cannot be resolved or is not a directory
    # Behaviour: MG-CLI-10
    # Behaviour: MG-ERR-21
    Given the workspace root is <root condition>
    When the user runs serve on that root
    Then stderr <outcome>
    And the exit status is 1
    Examples:
      | root condition              | outcome                                                     |
      | a path that does not exist  | names the missing path                                      |
      | a regular file             | reads "media viewer: workspace root is not a directory"     |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Serve opens the initial file when it is a regular file in the root
    # Behaviour: MG-CLI-11
    Given a workspace has a regular file at notes/today.md
    When the user runs serve with notes/today.md as the initial file
    Then the url in the ready record selects notes/today.md with a file query

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Serve selects README.md when the initial file is not usable
    # Behaviour: MG-CLI-12
    Given a workspace has a README.md file
    When the user runs serve with <initial file condition>
    Then the url in the ready record selects README.md with a file query
    Examples:
      | initial file condition                  |
      | no initial file                         |
      | a regular file outside the workspace    |
      | a directory inside the workspace        |

  # Exemption(e2e): the command prints or exits without starting a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Serve prints one ready record once its probe passes
    # Behaviour: MG-CLI-13
    When the user runs serve on a workspace
    Then the first line on stdout is one JSON ready record with type "ready" and version 1
    And the record names the root, the loopback port, the owner process and the server process
    And the server answers at the url in the record
