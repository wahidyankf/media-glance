Feature: File watching
  The browser stays current with saved changes in the folders it shows, and it reconnects and keeps the reader's
  place when the stream breaks.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A saved change in a watched folder sends a change event
    # Behaviour: MG-WATCH-01
    Given a browser is watching the workspace root through the events route
    When the file notes.md is <change>
    Then the stream sends a change event

    Examples:
      | change              |
      | saved in place      |
      | replaced atomically |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A burst of saves sends one change event 200 milliseconds after the last save
    # Behaviour: MG-WATCH-02
    Given a browser is watching the workspace root through the events route
    When the file notes.md is saved five times in quick succession
    Then the stream sends exactly one change event
    And the change event arrives 200 milliseconds after the last save

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A change in any folder the viewer shows sends a change event
    # Behaviour: MG-WATCH-03
    Given the reader has <setup>
    When the file <saved> is saved
    Then the stream sends a change event

    Examples:
      | setup                                          | saved               |
      | the workspace root open                        | root-note.md        |
      | the folder docs expanded in the explorer       | docs/extra.md       |
      | the file docs/guide.md open                    | docs/extra.md       |
      | the file docs/guide.md open with a link to assets/plot.png | assets/plot.png |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The stream watches at most 256 folder paths and drops the rest
    # Behaviour: MG-WATCH-04
    Given the reader has more folder paths to watch than the stream can hold
    When a file in the last folder in sorted path order is saved
    Then the stream sends no change event for that folder

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A watched folder that is replaced keeps sending change events
    # Behaviour: MG-WATCH-05
    Given the reader is watching the folder docs
    When the folder docs is <replacement>
    And a file in the new docs folder is saved
    Then the stream sends a change event

    Examples:
      | replacement                                       |
      | renamed away and a new folder takes its name      |
      | deleted and created again                         |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A watcher failure is shown to the reader and the browser reconnects
    # Behaviour: MG-WATCH-06
    Given a browser is watching the workspace root through the events route
    When the watcher fails
    Then the stream sends a watch error with the message "Live update watcher failed; reconnecting"
    And the page shows that message and reconnects

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A stream that cannot start its watcher is refused with 503
    # Behaviour: MG-WATCH-07
    Given the watcher cannot be created for the viewer
    When a client opens the events route
    Then the viewer answers 503 with the text watcher unavailable

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The page refreshes and shows Live each time its stream opens
    # Behaviour: MG-WATCH-08
    Given the page has just loaded the workspace
    When the event stream opens
    Then the page refreshes its folder tree and its file view
    And the status reads Live

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Reconnection waits longer after each failure up to 5 seconds
    # Behaviour: MG-WATCH-09
    Given the event stream has failed <failures> times in a row without opening
    When the page schedules its next reconnection
    Then the wait is <wait> seconds
    And the status reads Reconnecting…

    Examples:
      | failures | wait |
      | 1        | 1    |
      | 2        | 2    |
      | 3        | 4    |
      | 4        | 5    |
      | 5        | 5    |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Changes that arrive during a refresh cause one more refresh
    # Behaviour: MG-WATCH-10
    Given a refresh of the page is in progress
    When two more changes arrive from the stream during that refresh
    Then the page runs exactly one more refresh after the first one finishes

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A refresh keeps the place the reader is at
    # Behaviour: MG-WATCH-11
    Given the reader has <setup>
    When a change event refreshes the page
    Then <check>

    Examples:
      | setup                              | check                                   |
      | the sidebar scrolled down          | the sidebar keeps its scroll position   |
      | the document scrolled down         | the document keeps its scroll position  |
      | an image zoomed in                 | the image keeps its zoom level          |
      | an image in its expanded view      | the image stays in its expanded view    |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Expanding a folder or opening a file makes its folder report changes
    # Behaviour: MG-WATCH-12
    Given the reader has <action>
    When a file in <folder> is saved
    Then the stream sends a change event

    Examples:
      | action                                  | folder  |
      | just expanded the folder docs           | docs    |
      | just opened the file reports/notes.md   | reports |