Feature: Markdown and code
  Markdown documents render with links, images and fenced code, and source code shows highlighting and a Copy button.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A Markdown file is shown as a rendered document
    # Behaviour: MG-MD-01
    Given the workspace holds <file>
    When the user opens <file>
    Then the document shows the Markdown rendered and not as raw text

    Examples:
      | file |
      | notes.md |
      | guide.markdown |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Markdown renders tables task lists strikethrough and heading anchors
    # Behaviour: MG-MD-02
    Given a Markdown file holds <feature>
    When the user opens the file
    Then the document shows <result>

    Examples:
      | feature | result |
      | a pipe table | a table with a header row |
      | a task list item marked done | a checked task list box |
      | text wrapped in double tildes | struck-through text |
      | a heading | the heading with an anchor id taken from its text |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A link to another local file opens inside the viewer
    # Behaviour: MG-MD-03
    Given a document in the workspace root links to plan.md
    When the user clicks the link
    Then plan.md is shown in the document panel
    And the browser stays on the viewer page

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A local link resolves from its document or from the workspace root
    # Behaviour: MG-MD-04
    Given a document at <document> links to <link>
    When the user clicks the link
    Then the viewer opens <target>

    Examples:
      | document | link | target |
      | docs/guide.md | ../plan.md | plan.md |
      | docs/guide.md | /notes/todo.md | notes/todo.md |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A link with a javascript scheme has an empty href
    # Behaviour: MG-MD-05
    Given a Markdown document holds a link whose address uses the javascript scheme
    When the user opens the document
    Then the rendered link has an empty href

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: HTTP and HTTPS links open in a new tab without a referrer
    # Behaviour: MG-MD-06
    Given a document holds a link to <address>
    When the user opens the document
    Then the link opens in a new tab and sends no referrer

    Examples:
      | address |
      | https://docs.example.org/page |
      | http://docs.example.org/page |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A mailto link keeps its normal mail behaviour
    # Behaviour: MG-MD-07
    Given a document holds a link to mailto:team@example.org
    When the user opens the document
    Then the link keeps its mailto address and does not open a new tab

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A local image loads from the workspace relative to its document
    # Behaviour: MG-MD-08
    Given a document at docs/guide.md shows the image ../img/logo.png
    When the user opens the document
    Then the image is loaded from the workspace file img/logo.png

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A remote image loads from its own host
    # Behaviour: MG-MD-09
    Given a document shows the image https://images.example.org/chart.png
    When the user opens the document
    Then the image is requested from images.example.org

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Images in a Markdown document load lazily
    # Behaviour: MG-MD-09
    Given a document shows an image
    When the user opens the document
    Then the image is marked to load lazily

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A recognised source file is shown with syntax highlighting
    # Behaviour: MG-CODE-01
    Given the workspace holds main.go
    When the user opens main.go
    Then the file text is highlighted as Go

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Fenced code is highlighted only for a known language
    # Behaviour: MG-CODE-02
    Given a document holds a fenced code block labelled <language>
    When the user opens the document
    Then the block is <appearance>

    Examples:
      | language | appearance |
      | go | highlighted |
      | no-such-language | shown as plain text |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Highlighting keeps every character including CRLF line endings
    # Behaviour: MG-CODE-03
    Given the workspace holds main.go with CRLF line endings
    When the user opens main.go
    Then the highlighted text matches the file text exactly with its line endings

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Source files over the 128 KiB highlighting limit stay plain text
    # Behaviour: MG-CODE-04
    Given the workspace holds <file>
    When the user opens <file>
    Then the file is <appearance>

    Examples:
      | file | appearance |
      | a Go file of exactly 128 KiB | highlighted |
      | a Go file of 128 KiB plus one byte | shown as plain text |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A source file that is not valid UTF-8 is offered only as a download
    # Behaviour: MG-CODE-04
    Given the workspace holds a Go file that is not valid UTF-8
    When the user opens the file
    Then the document says This file is available to download.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Later fenced code stays plain once the document budget is used up
    # Behaviour: MG-CODE-05
    Given a document holds a fenced Go block of 120 KiB
    And a second fenced Go block of 16 KiB follows it
    When the user opens the document
    Then the second block is shown as plain text

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Code blocks and plain text previews have a Copy button
    # Behaviour: MG-CODE-06
    Given <place>
    When the user opens it
    Then the code has a Copy button

    Examples:
      | place |
      | a document holds a fenced code block |
      | the workspace holds notes.txt, a plain text file |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Copy puts the exact text on the clipboard with tabs and newlines kept
    # Behaviour: MG-CODE-07
    Given a code block holds two lines, the second indented with a tab
    When the user presses Copy
    Then the clipboard holds exactly those two lines with the tab and the newline

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Copy reports whether the clipboard accepted the text
    # Behaviour: MG-CODE-08
    Given the clipboard <clipboard>
    When the user presses Copy
    Then the status beside the button says <feedback>

    Examples:
      | clipboard | feedback |
      | accepts the text | Copied |
      | refuses the text | Copy failed |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The Copy button is disabled while a copy is pending
    # Behaviour: MG-CODE-09
    Given the clipboard has not yet answered a copy request
    When the user presses Copy
    Then the Copy button is disabled

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Inline code and Mermaid diagrams have no Copy button
    # Behaviour: MG-CODE-09
    Given a document holds inline code and a mermaid diagram
    When the user opens the document
    Then neither the inline code nor the diagram has a Copy button