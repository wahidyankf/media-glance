Feature: Server lifecycle
  A viewer server binds to loopback, keeps its registry record while running, and stops on request or owner exit.

  # Exemption(e2e): needs process signals, stdin or raw sockets, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Serve binds the loopback address on the first free port
    # Behaviour: MG-SERVER-01
    Given port 57300 is already in use by another program
    When the user runs serve on a workspace
    Then the ready record reports port 57301 on the loopback address 127.0.0.1

  # Exemption(e2e): needs process signals, stdin or raw sockets, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Serve stops when its owner process does not exist
    # Behaviour: MG-SERVER-02
    # Behaviour: MG-ERR-23
    Given no process has the owner process id given to serve
    When the user runs serve with that owner process id
    Then stderr says the owner process is unavailable
    And no ready record is printed
    And the exit status is 1

  # Exemption(e2e): needs process signals, stdin or raw sockets, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Serve does not publish a server that fails its startup check
    # Behaviour: MG-SERVER-03
    Given the server's startup check does not match its registry record
    When the user runs serve on a workspace
    Then no ready record is printed
    And no registry record is left in the state directory
    And the exit status is 1

  # Exemption(e2e): needs process signals, stdin or raw sockets, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A running server has a private registry record
    # Behaviour: MG-SERVER-04
    When the user runs serve on a workspace
    Then a registry record for the server instance exists in the state directory
    And the record file is readable only by its owner

  # Exemption(e2e): needs process signals, stdin or raw sockets, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The registry record is removed when the server stops
    # Behaviour: MG-SERVER-04
    Given a served workspace with its registry record in place
    When the owner sends the stop line to the server
    Then no registry record for that instance remains

  # Exemption(e2e): needs process signals, stdin or raw sockets, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Serve stops on a stop line, a closed pipe, SIGINT or SIGTERM
    # Behaviour: MG-SERVER-05
    Given a served workspace
    When <trigger>
    Then the server no longer answers on its port
    And the exit status is 0
    Examples:
      | trigger                                    |
      | the owner sends the stop line              |
      | the owner closes the ownership pipe        |
      | the process receives an interrupt signal   |
      | the process receives a terminate signal    |

  # Exemption(e2e): needs process signals, stdin or raw sockets, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Serve stops within 2 seconds after its owner process exits
    # Behaviour: MG-SERVER-06
    Given a served workspace whose owner process is running
    When the owner process exits
    Then the server no longer answers within 2 seconds

  # Exemption(e2e): the stream owner is stopped, so no page can observe the end; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Shutdown ends open live update streams
    # Behaviour: MG-SERVER-07
    Given a browser holds an open live update stream from a served workspace
    When the server shuts down
    Then the live update stream ends

  # Exemption(e2e): needs process signals, stdin or raw sockets, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A suspended owner keeps its server running
    # Behaviour: MG-SERVER-08
    Given a served workspace whose owner process is suspended but still alive
    When 2 seconds pass
    Then the server still answers on its port

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Each start gets a new instance identity and access token
    # Behaviour: MG-SERVER-09
    When the user starts serve twice on the same workspace
    Then the two ready records have different instance identities
    And each url carries a 64-character access token segment

  # Exemption(e2e): a browser cannot send raw oversized request headers; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A request with headers over 16 KiB is refused
    # Behaviour: MG-SERVER-10
    Given a served workspace
    When a client sends request headers larger than 16 KiB
    Then the request is refused and the connection closes

  # Exemption(e2e): needs a raw keep-alive connection held idle for 30 seconds; alternative-proof: test:integration
  @e2e-exempt
  Scenario: An idle connection is closed after 30 seconds
    # Behaviour: MG-SERVER-10
    Given a client sends one request on a keep-alive connection to a served workspace and then sends nothing
    When 30 seconds pass
    Then the server closes the connection

  # Exemption(e2e): needs every port occupied before start, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Serve fails when every port from 57300 to 57399 is busy
    # Behaviour: MG-ERR-22
    Given every port from 57300 to 57399 is in use
    When the user runs serve on a workspace
    Then stderr reads "media viewer: all media viewer ports 57300–57399 are occupied"
    And the exit status is 1

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Opening twice in one session reuses the same server
    # Behaviour: MG-LIFE-01
    Given the viewer was opened once in this Neovim session
    When the user opens the viewer again
    Then the same server answers on the same port
    And no second server is started

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Reopening while starting keeps the newest saved file
    # Behaviour: MG-LIFE-02
    Given the viewer is starting from one saved file
    When the user opens the viewer again from a second saved file before the server is ready
    Then the browser opens the second saved file once the server is ready

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The browser opens the saved file once the server is ready
    # Behaviour: MG-LIFE-03
    Given the user is editing a saved file inside the workspace root
    When the user opens the viewer and the server becomes ready
    Then the browser opens the server url with a file query for that saved file

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Shutdown and Neovim exit stop only this session's server
    # Behaviour: MG-LIFE-04
    Given this Neovim session and another Neovim session each run a server
    When <trigger>
    Then this session's server stops
    And the other session's server still answers
    Examples:
      | trigger                          |
      | the shutdown function is called  |
      | Neovim exits normally            |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Opening while the server is stopping asks the user to open again
    # Behaviour: MG-LIFE-05
    Given the viewer server is stopping
    When the user opens the viewer
    Then a warning says the viewer is stopping and to open again after it exits
    And no new server is started

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Closing the browser tab leaves the server running
    # Behaviour: MG-LIFE-06
    Given a browser tab shows a served workspace
    When the user closes the browser tab
    Then the server still answers on its port

  # Exemption(e2e): the CLI lists and opens another session's server, not a page; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Listing another session's server does not change its owner
    # Behaviour: MG-LIFE-07
    Given another Neovim session owns a running server
    When this session lists and opens that server
    Then the server still reports the other session's owner process id
