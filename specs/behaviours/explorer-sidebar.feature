Feature: Explorer sidebar
  The explorer lists workspace folders on demand, opens and reveals files, and lets the reader hide and resize the
  sidebar with the pointer, the keyboard and a saved width.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A folder shows its contents when the reader first expands it
    # Behaviour: MG-SIDEBAR-01
    Given the workspace holds the folder docs with the file guide.md
    And the explorer shows the folder docs collapsed
    When the reader expands the folder docs
    Then the explorer lists guide.md under docs

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Clicking a file opens it and marks it as the current page
    # Behaviour: MG-SIDEBAR-02
    Given the workspace holds the file notes.md
    When the reader clicks notes.md in the explorer
    Then the document panel shows notes.md
    And the explorer marks notes.md as the current page

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Opening a file expands its folders and scrolls it into view
    # Behaviour: MG-SIDEBAR-03
    Given the workspace holds the file docs/deep/guide.md
    When the reader opens docs/deep/guide.md
    Then the explorer shows the folders docs and deep expanded
    And the explorer scrolls guide.md into view

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The sidebar shortcut uses Cmd on macOS and Ctrl on other platforms
    # Behaviour: MG-SIDEBAR-04
    # Behaviour: MG-SIDEBAR-05
    Given the reader is on <platform> with the sidebar shown
    When the reader presses <keys>
    Then the sidebar is <result>

    Examples:
      | platform | keys   | result |
      | Linux    | Ctrl+B | hidden |
      | Windows  | Ctrl+B | hidden |
      | macOS    | Cmd+B  | hidden |
      | macOS    | Ctrl+B | shown  |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The sidebar shortcut does nothing in these situations
    # Behaviour: MG-SIDEBAR-06
    Given the reader is on Linux with the sidebar shown
    And <situation>
    When the reader presses <keys>
    Then the sidebar stays shown

    Examples:
      | situation                            | keys         |
      | the file finder dialog is open       | Ctrl+B       |
      | the reader is typing in a text field | Ctrl+B       |
      | the Alt key is held                  | Ctrl+Alt+B   |
      | the Shift key is held                | Ctrl+Shift+B |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The header button names the next action and reports the sidebar state
    # Behaviour: MG-SIDEBAR-07
    Given the sidebar is <state>
    Then the header button reads "<label>"
    And the header button reports aria-expanded as <expanded>

    Examples:
      | state  | label        | expanded |
      | shown  | Hide sidebar | true     |
      | hidden | Show sidebar | false    |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A hidden sidebar stays hidden after the page reloads
    # Behaviour: MG-SIDEBAR-08
    Given the reader has hidden the sidebar
    When the reader reloads the page in the same browser
    Then the sidebar is still hidden

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Dragging the right edge of the sidebar changes its width
    # Behaviour: MG-SIDEBAR-09
    Given the window is 1200 pixels wide and the sidebar is 272 pixels wide
    When the reader drags the right edge 50 pixels to the right
    Then the sidebar is 322 pixels wide

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Double-clicking the right edge restores the default width
    # Behaviour: MG-SIDEBAR-09
    Given the window is 1200 pixels wide and the reader has dragged the sidebar to 322 pixels
    When the reader double-clicks the right edge
    Then the sidebar returns to its default width of 272 pixels

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The sidebar width stays between 176 and the smaller of 640 pixels or 60 percent of the window
    # Behaviour: MG-SIDEBAR-10
    Given the root font size is 16 pixels and the window is <window> pixels wide
    When the reader drags the right edge to <target> pixels wide
    Then the sidebar is <width> pixels wide

    Examples:
      | window | target | width |
      | 1200   | 900    | 640   |
      | 800    | 900    | 480   |
      | 800    | 50     | 176   |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The default sidebar width is 17rem and 11rem in a window 700 pixels wide or narrower
    # Behaviour: MG-SIDEBAR-11
    Given the root font size is 16 pixels and no sidebar width has been chosen
    And the window is <window> pixels wide
    Then the sidebar is <width> pixels wide

    Examples:
      | window | width |
      | 1200   | 272   |
      | 701    | 272   |
      | 700    | 176   |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The arrow Home and End keys resize the sidebar from its right edge
    # Behaviour: MG-SIDEBAR-12
    Given the root font size is 16 pixels, the window is 1200 pixels wide and the sidebar is 272 pixels wide
    When the reader presses <key> on the focused right edge
    Then the sidebar is <width> pixels wide

    Examples:
      | key              | width |
      | ArrowRight       | 288   |
      | ArrowLeft        | 256   |
      | Shift+ArrowRight | 336   |
      | Shift+ArrowLeft  | 208   |
      | Home             | 176   |
      | End              | 640   |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A chosen sidebar width is kept after the page reloads
    # Behaviour: MG-SIDEBAR-13
    Given the window is 1200 pixels wide and the reader has dragged the sidebar to 322 pixels
    When the reader reloads the page
    Then the sidebar is 322 pixels wide

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A saved sidebar width that is not a plain number is ignored
    # Behaviour: MG-SIDEBAR-13
    Given the window is 1200 pixels wide and the saved sidebar width is "<saved>"
    When the reader opens the page
    Then the sidebar uses its default width of 272 pixels

    Examples:
      | saved |
      | wide  |
      | 12px  |
      | 16rem |