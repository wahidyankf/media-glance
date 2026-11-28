Feature: Workspace access
  A local viewer shows its workspace only to its own address and access token, and it refuses paths that leave the
  workspace.

  # Exemption(e2e): a browser sets its own Host header; raw HTTP clients only; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Requests with a foreign host header are refused
    # Behaviour: MG-SEC-01
    Given a viewer is running for a workspace
    When a client sends a request with the host header "<host>"
    Then the viewer answers 403 with the text invalid host

    Examples:
      | host         |
      | localhost    |
      | evil.example |
      | 127.0.0.1:1  |

  # Exemption(e2e): a page cannot set its Origin header; raw HTTP clients only; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Requests from another origin are refused
    # Behaviour: MG-SEC-02
    Given a viewer is running for a workspace
    When a client sends a request with the origin "<origin>"
    Then the viewer answers 403 with the text invalid origin

    Examples:
      | origin               |
      | https://evil.example |
      | http://localhost     |
      | null                 |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Requests outside the access token path are not found
    # Behaviour: MG-SEC-03
    Given a viewer is running for a workspace
    When a client requests the path "<path>"
    Then the viewer answers 404

    Examples:
      | path                      |
      | /                         |
      | /api/info                 |
      | /v/not-the-token/api/info |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Every response carries the safety headers
    # Behaviour: MG-SEC-04
    Given a viewer is running for a workspace
    When a client makes <request>
    Then the response carries the headers nosniff, no-store and no-referrer

    Examples:
      | request                              |
      | a request for the viewer page        |
      | a request outside the access token   |
      | a request with a foreign host header |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The viewer page allows scripts only from its own origin
    # Behaviour: MG-SEC-05
    Given a viewer is running for a workspace
    When a client requests the viewer page
    Then the content security policy allows scripts only from the viewer's own origin

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Remote images may load from any host
    # Behaviour: MG-SEC-08
    Given a viewer is running for a workspace
    When a client requests the viewer page
    Then the content security policy allows images from https and http sources

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A raw HTML file is served as sandboxed plain text
    # Behaviour: MG-SEC-06
    Given the workspace holds a file named page.html
    When a client requests the raw file page.html
    Then the response is plain text and its content security policy starts with sandbox

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Raw HTML in a Markdown document is shown as escaped text
    # Behaviour: MG-SEC-07
    Given the workspace holds a Markdown file with a script element in its text
    When a client requests that file as a document
    Then the document HTML shows the script element as escaped text
    And the document HTML holds no live script element

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A caller holding the viewer URL can read workspace files
    # Behaviour: MG-SEC-09
    Given the workspace holds a file named notes.md
    When a client requests notes.md using the viewer URL with its access token
    Then the response returns the details of notes.md and its content

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Folders are listed before files in case-insensitive name order
    # Behaviour: MG-FS-01
    Given the workspace root holds the files beta.md and Alpha.md
    And the workspace root holds the folders docs and Assets
    When a client lists the workspace root
    Then the entries appear in the order Assets, docs, Alpha.md, beta.md

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Excluded folder names are left out of the explorer listing
    # Behaviour: MG-FS-02
    Given the workspace root holds a folder named "<folder>" with a file in it
    When a client lists the workspace root
    Then the listing does not include "<folder>"

    Examples:
      | folder       |
      | .git         |
      | node_modules |
      | .cache       |
      | worktrees    |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Excluded folder names are left out of search results
    # Behaviour: MG-FS-02
    Given the workspace holds a file named target.md inside a folder named "<folder>"
    When a client searches for "target"
    Then the search results do not include the file target.md from that folder

    Examples:
      | folder       |
      | .git         |
      | node_modules |
      | .cache       |
      | worktrees    |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Other hidden folders appear in the explorer listing
    # Behaviour: MG-FS-03
    Given the workspace root holds a hidden folder named .notes with a file in it
    When a client lists the workspace root
    Then the listing includes the folder .notes

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A file in an excluded folder is still readable by its path
    # Behaviour: MG-FS-03
    Given the workspace holds the file node_modules/pkg/readme.md
    When a client requests the file node_modules/pkg/readme.md
    Then the response returns the content of readme.md

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A path that leaves the workspace is refused
    # Behaviour: MG-FS-04
    Given a viewer is running for a workspace
    When a client asks for the file with the path query value "<path>"
    Then the viewer answers 404 with the text file is unavailable

    Examples:
      | path          |
      | ../outside.md |
      | /etc/hosts    |
      | notes.md%00   |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A symbolic link that points outside the workspace is refused
    # Behaviour: MG-FS-05
    Given the workspace holds a symbolic link named alias.md to a file outside the workspace
    When a client requests the file alias.md
    Then the viewer answers 404 with the text file is unavailable

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A special file in the workspace cannot be viewed
    # Behaviour: MG-FS-06
    Given the workspace holds a <kind> named special-entry
    When a client requests the file special-entry
    Then the viewer answers 404 with the text file is unavailable

    Examples:
      | kind        |
      | named pipe  |
      | socket file |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: A file that cannot be shown inline is offered as a download
    # Behaviour: MG-FS-07
    Given the workspace holds a file named sample.dat that is <condition>
    When a client requests the file sample.dat
    Then the file kind is download
    And the response has neither html nor text content

    Examples:
      | condition                           |
      | a text file larger than 2 MiB       |
      | a binary file with a NUL byte       |
      | a text file that is not valid UTF-8 |
