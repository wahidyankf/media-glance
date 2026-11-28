Feature: File finder
  The Search files dialog finds workspace files by name or relative path and opens the one chosen.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A keyboard shortcut opens the Search files dialog
    # Behaviour: MG-FINDER-01
    Given the viewer is open on <platform>
    When the user presses <shortcut>
    Then the Search files dialog is <dialog>

    Examples:
      | shortcut | platform | dialog |
      | Ctrl+K | a Mac | open |
      | Ctrl+K | Windows or Linux | open |
      | Cmd+K | a Mac | closed |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Ctrl+K in an open finder moves focus to the search field
    # Behaviour: MG-FINDER-02
    Given the Search files dialog is open and focus is on the Close button
    When the user presses Ctrl+K
    Then focus is in the File name or path field

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: An empty search field asks for a query and lists no files
    # Behaviour: MG-FINDER-03
    Given the Search files dialog has just opened
    When nothing is typed
    Then the status says Type to search files.
    And no results are listed

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Typing shows Waiting to search and then Searching after 150 milliseconds
    # Behaviour: MG-FINDER-04
    Given the Search files dialog is open
    When the user types notes
    Then the status says Waiting to search
    And after 150 milliseconds the status says Searching

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A search query longer than 256 characters is refused before it is sent
    # Behaviour: MG-FINDER-05
    Given the Search files dialog is open
    When the user types a query of <length> characters
    Then <result>

    Examples:
      | length | result |
      | 256 | the search is sent to the server |
      | 257 | the status says Search queries can contain at most 256 characters |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A query matches file names and relative paths in any letter case
    # Behaviour: MG-FINDER-06
    Given the workspace holds Plan.md and docs/Guide.md
    When the user searches for <query>
    Then <listed> is listed

    Examples:
      | query | listed |
      | PLAN | Plan.md |
      | DOCS/GUIDE | docs/Guide.md |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Results rank by exact name, prefix, contains, path contains, then letters
    # Behaviour: MG-FINDER-07
    Given the workspace holds a file named notes
    And the workspace holds a file named notes-draft.md
    And the workspace holds a file named my-notes.md
    And the workspace holds a file at archive/notes/readme.md
    And the workspace holds a file named n-o-t-e-s-list.txt
    When the user searches for notes
    Then the results are listed in that order

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Equal ranks are ordered by the tie breakers in turn
    # Behaviour: MG-FINDER-08
    Given the workspace holds <listed first> and <listed second>
    When the user searches for ab
    Then <listed first> is listed before <listed second>

    Examples:
      | tie breaker | listed first | listed second |
      | smaller gap between matched letters | a-bq.txt | a-x-b.txt |
      | earlier match | xab.txt | yyab.txt |
      | shorter path | ab.txt | dir/ab.txt |
      | alphabetical order | ab-a.txt | ab-b.txt |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Files in a collapsed folder are found
    # Behaviour: MG-FINDER-09
    Given a folder named archive is collapsed in the sidebar
    And the folder archive holds deep-notes.md
    When the user searches for deep-notes
    Then archive/deep-notes.md is listed

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Files inside an excluded folder are not found
    # Behaviour: MG-FINDER-09
    Given a folder named <folder> holds secret-plan.md
    When the user searches for secret-plan
    Then no results are listed

    Examples:
      | folder |
      | .git |
      | node_modules |
      | .cache |
      | worktrees |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A search that reaches a scan limit says the results may be incomplete
    # Behaviour: MG-FINDER-10
    Given <condition>
    When the user searches for report
    Then the status says the results may be incomplete

    Examples:
      | condition |
      | the workspace holds more than 50,000 entries |
      | a folder is nested more than 64 levels deep |
      | the scan runs longer than 2 seconds |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The status reports how many files match
    # Behaviour: MG-FINDER-11
    Given the workspace has <count> files whose name contains report
    When the user searches for report
    Then the status says <status>

    Examples:
      | count | status |
      | 0 | No matching files. |
      | 1 | 1 file found. |
      | 3 | 3 files found. |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Search lists at most 50 results and says results may be incomplete
    # Behaviour: MG-FINDER-11
    Given the workspace has 60 files whose name contains report
    When the user searches for report
    Then 50 results are listed
    And the status says 50 files found; results may be incomplete.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Up and Down move the highlight through the results and wrap around
    # Behaviour: MG-FINDER-12
    Given the search lists three results
    When the user presses Down four times
    Then the first result is highlighted
    And pressing Up from the first result highlights the last result

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Enter opens the highlighted result or the first match when none is highlighted
    # Behaviour: MG-FINDER-13
    Given the search lists three results a.md, b.md and c.md
    And <highlight>
    When the user presses Enter
    Then <opened> is opened

    Examples:
      | highlight | opened |
      | no result is highlighted | a.md |
      | the second result is highlighted | b.md |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Clicking a result opens that file
    # Behaviour: MG-FINDER-14
    Given the search lists the result plan.md
    When the user clicks plan.md
    Then plan.md is shown in the document panel

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Escape closes the finder and returns focus to the control that opened it
    # Behaviour: MG-FINDER-14
    Given the user opened the finder with the Search files button
    When the user presses Escape
    Then the Search files dialog is closed
    And focus is back on the Search files button

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A search response that arrives after the query changed is ignored
    # Behaviour: MG-FINDER-15
    Given a search for notes is still waiting for the server
    And the user has changed the query to plan
    When the server answers the search for notes with notes.md
    Then notes.md is not listed

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A failed search shows its error message in the error colour
    # Behaviour: MG-FINDER-15
    Given the server answers the search with an error message
    When the user searches for notes
    Then the status shows that error message in the error colour
