Feature: Viewer shell
  The viewer page names the workspace, reports its connection state, and shows the empty, error and document states
  a reader sees.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The page title names the workspace folder after the first load
    # Behaviour: MG-UI-01
    Given a viewer is running for the workspace at the path /work/docs-site
    When the page finishes its first load
    Then the page title reads "docs-site · Workspace media"

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The header shows the folder name and not the full path
    # Behaviour: MG-UI-02
    Given a viewer is running for the workspace at the path /work/docs-site
    When the page finishes its first load
    Then the header shows docs-site
    And the header does not show /work/docs-site

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The status reads the connection state of the page
    # Behaviour: MG-UI-03
    Given a viewer is running for a workspace
    And <moment>
    Then the status reads "<status>"

    Examples:
      | moment                          | status      |
      | the page has just been opened    | Connecting… |
      | the event stream has opened      | Live        |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The status reads Unavailable when the workspace info cannot be loaded
    # Behaviour: MG-UI-03
    Given the info route of the viewer answers with an error
    When the page is opened
    Then the status reads Unavailable
    And the panel shows the error message in red

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: With no file open the panel asks the reader to choose one
    # Behaviour: MG-UI-04
    Given a viewer is running for a workspace
    And no file is named in the page address
    When the page finishes its first load
    Then the panel reads "Choose a file from the sidebar."

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A file view starts with the file path as its title line
    # Behaviour: MG-UI-05
    Given the workspace holds the file docs/guide.md
    When the reader opens docs/guide.md
    Then the first line of the document panel is docs/guide.md

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A file view ends with a Download file link
    # Behaviour: MG-UI-06
    Given the workspace holds the file docs/guide.md
    When the reader opens docs/guide.md
    Then the last item of the document panel is a link named "Download file"
    And the link fetches the file as a download

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A failed file request shows the server message as red error text
    # Behaviour: MG-UI-07
    Given the workspace holds no file named missing.md
    When the reader opens missing.md from the page address
    Then the document panel shows the text "file is unavailable"
    And that text is shown in red

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A page address names a file and a heading and opens the file at that heading
    # Behaviour: MG-UI-08
    Given the workspace holds the file docs/guide.md with a heading named Install
    When the reader opens the page address with the file docs/guide.md and the fragment install
    Then the document panel shows docs/guide.md
    And the page scrolls to the Install heading

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The viewer loads its four font families from its own address
    # Behaviour: MG-UI-09
    Given a viewer is running for a workspace
    When the page is opened
    Then the page uses the Source Serif 4, Source Sans 3, Source Code Pro and STIX Two Math faces
    And each face is served by the viewer and not by another host

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The document column stops at 123 characters without changing text size
    # Behaviour: MG-UI-10
    Given the reader opens a document in a wide window
    When the reader compares that window with a narrower one
    Then the document column is at most 123 characters wide
    And the text size is the same in both windows

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Media fitting and diagram drawing wait until the fonts have loaded
    # Behaviour: MG-UI-11
    Given a document with an image and a diagram is open
    And the fonts are still loading
    When the fonts finish loading
    Then the image is fitted and the diagram is drawn only after that