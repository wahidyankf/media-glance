Feature: File history
  Ctrl+O and Ctrl+I walk the files opened in one browser tab, and browser Back and Forward move through them too.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Ctrl+O goes back to the file opened before the current one
    # Behaviour: MG-HISTORY-01
    Given the user opened one.md and then two.md
    When the user presses Ctrl+O
    Then one.md is shown

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Ctrl+I goes forward again after going back
    # Behaviour: MG-HISTORY-01
    Given the user opened one.md and then two.md and pressed Ctrl+O
    When the user presses Ctrl+I
    Then two.md is shown

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Opening a different file adds it to the history
    # Behaviour: MG-HISTORY-02
    Given the user has opened one.md
    When the user opens two.md and then presses Ctrl+O
    Then one.md is shown

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Reopening the current file adds nothing to the history
    # Behaviour: MG-HISTORY-02
    Given the user opened one.md and then two.md
    When the user opens two.md again and then presses Ctrl+O
    Then one.md is shown

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Opening a file after going back drops the forward files
    # Behaviour: MG-HISTORY-03
    Given the user opened one.md and then two.md and pressed Ctrl+O
    When the user opens three.md and then presses Ctrl+I
    Then three.md is still shown

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A file that no longer opens is skipped and removed from the history
    # Behaviour: MG-HISTORY-04
    Given the user opened one.md then two.md then three.md
    And two.md has been deleted from the workspace
    When the user presses Ctrl+O
    Then one.md is shown

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Browser Back moves the position without adding a history entry
    # Behaviour: MG-HISTORY-05
    Given the user opened one.md and then two.md
    When the user presses the browser Back button
    Then one.md is shown
    And pressing Ctrl+I shows two.md

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Reloading the page starts a new history
    # Behaviour: MG-HISTORY-06
    Given the user opened one.md and then two.md in this tab
    When the user reloads the page
    Then pressing Ctrl+O does nothing and two.md stays shown

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Ctrl+O and Ctrl+I do nothing in the finder, a text field or with another modifier
    # Behaviour: MG-HISTORY-07
    Given the user opened one.md and then two.md
    And <condition>
    When the user presses Ctrl+O
    Then two.md is still shown

    Examples:
      | condition |
      | the Search files dialog is open |
      | focus is in a text field |
      | Shift is held as well |
      | Alt is held as well |
      | Cmd is held as well |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: On macOS Ctrl+O still goes back through the history
    # Behaviour: MG-HISTORY-08
    Given the viewer runs on macOS
    And the user opened one.md and then two.md
    When the user presses Ctrl+O
    Then one.md is shown

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Ctrl+O and Ctrl+I do nothing at either end of the history
    # Behaviour: MG-HISTORY-08
    Given <position>
    When the user presses <key>
    Then <file> is still shown

    Examples:
      | position | key | file |
      | only one.md has been opened in this tab | Ctrl+O | one.md |
      | one.md and then two.md were opened and two.md is shown | Ctrl+I | two.md |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A focused PDF pane takes Ctrl+O and Ctrl+I
    # Behaviour: MG-HISTORY-09
    Given the user opened one.md and then report.pdf
    And the PDF pane has keyboard focus
    When the user presses Ctrl+O
    Then report.pdf is still shown
