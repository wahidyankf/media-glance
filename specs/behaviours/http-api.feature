Feature: HTTP API
  The viewer's HTTP routes return workspace data, search results and stylesheets, and the status codes and texts a
  local client gets when a request fails.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The info route returns the ready record with the viewer URL
    # Behaviour: MG-API-01
    Given a viewer is running for a workspace
    When a client requests the info route
    Then the response is JSON that names the workspace root and the port
    And the response url includes the access token path

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The tree route lists the entries of a folder
    # Behaviour: MG-API-02
    Given the workspace holds the folder docs with the files guide.md and notes.txt
    When a client requests the tree route for the folder docs
    Then the response lists docs/guide.md and docs/notes.txt as entries of kind file

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The tree route answers 404 for a folder that is unavailable
    # Behaviour: MG-API-02
    Given the workspace holds a file named guide.md
    When a client requests the tree route for "<path>"
    Then the viewer answers 404 with the text directory is unavailable

    Examples:
      | path       |
      | missing    |
      | guide.md   |
      | ../outside |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The tree route answers 403 for a folder that cannot be read
    # Behaviour: MG-API-03
    Given the workspace holds a folder named docs that the viewer cannot read
    When a client requests the tree route for the folder docs
    Then the viewer answers 403 with the text cannot read directory

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The file route returns the details and content of a file
    # Behaviour: MG-API-04
    Given the workspace holds a file named <name>
    When a client requests the file route for <name>
    Then the response has the kind <kind> and the name <name>
    And the response carries a non-empty <field> field

    Examples:
      | name     | kind     | field |
      | guide.md | markdown | html  |
      | main.go  | text     | text  |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The file route refuses a file that is unavailable or unreadable
    # Behaviour: MG-API-05
    Given the workspace is set up with <setup>
    When a client requests the file route for <path>
    Then the viewer answers <status> with the text <text>

    Examples:
      | setup                                  | path       | status | text                |
      | no file named missing.md               | missing.md | 404    | file is unavailable |
      | a folder named docs                    | docs       | 404    | file is unavailable |
      | a file named secret.md that cannot be read | secret.md | 403  | cannot read file    |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The file route answers 500 when a Markdown document cannot be rendered
    # Behaviour: MG-API-06
    Given the workspace holds a Markdown document that the renderer rejects
    When a client requests the file route for that document
    Then the viewer answers 500 with the text cannot render document

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The raw route streams a file with its content type
    # Behaviour: MG-API-07
    Given the workspace holds a file named <name>
    When a client requests the raw route for <name>
    Then the response content type is <type>
    And the response body is the bytes of the file

    Examples:
      | name               | type                     |
      | photo.png          | image/png                |
      | archive.unknownext | application/octet-stream |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The raw route sends an attachment header when a download is requested
    # Behaviour: MG-API-08
    Given the workspace holds a file named report.pdf
    When a client requests the raw route for report.pdf with download set to 1
    Then the response has an attachment content disposition that names report.pdf

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The raw route returns only the requested byte range
    # Behaviour: MG-API-09
    Given the workspace holds a file named clip.bin with ten bytes
    When a client requests the raw route for clip.bin with the byte range 0 to 4
    Then the response status is 206 Partial Content
    And the response body is the first five bytes of the file

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The search route returns matching entries
    # Behaviour: MG-API-10
    Given the workspace holds the files release-notes.md and changelog.md
    When a client searches for "notes"
    Then the response lists release-notes.md as an entry
    And the response reports incomplete as false

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The search route reports incomplete when more than 50 files match
    # Behaviour: MG-API-10
    Given the workspace holds 51 files whose names contain the word match
    When a client searches for "match"
    Then the response lists 50 entries
    And the response reports incomplete as true

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: An empty search query returns no entries
    # Behaviour: MG-API-10
    Given the workspace holds the file notes.md
    When a client searches for an empty query
    Then the response lists no entries
    And the response reports incomplete as false

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The search route refuses a query longer than 256 characters
    # Behaviour: MG-API-11
    Given a viewer is running for a workspace
    When a client searches for a query of 257 characters
    Then the viewer answers 400 with the text query is too long

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The search route accepts a query of exactly 256 characters
    # Behaviour: MG-API-11
    Given a viewer is running for a workspace
    When a client searches for a query of 256 characters
    Then the viewer answers 200 with a search response

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The events route refuses malformed watch directories
    # Behaviour: MG-API-12
    Given a viewer is running for a workspace
    When a client opens the events route with the watch directories "<dirs>"
    Then the viewer answers 400 with the text invalid watch directories

    Examples:
      | dirs                             |
      | a value that is not JSON         |
      | a JSON list of 257 folder names  |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The events route refuses an absolute selected path
    # Behaviour: MG-API-12
    Given a viewer is running for a workspace
    When a client opens the events route with the selected path "/etc/hosts"
    Then the viewer answers 400 with the text invalid selected path

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The syntax stylesheet holds highlight rules for both themes
    # Behaviour: MG-API-13
    Given a viewer is running for a workspace
    When a client requests the syntax stylesheet route
    Then the response is CSS with the content type text/css
    And the rules apply to the light theme and to the dark theme

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Only GET and HEAD reach the viewer routes
    # Behaviour: MG-API-14
    Given a viewer is running for a workspace
    When a client sends a <method> request to the info route
    Then the viewer answers <status>

    Examples:
      | method | status |
      | GET    | 200    |
      | HEAD   | 200    |
      | POST   | 405    |
      | DELETE | 405    |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The stop route returns the instance and then stops the viewer
    # Behaviour: MG-API-15
    Given a viewer is running for a workspace
    When a client sends a POST request to the stop route
    Then the response is JSON that names the viewer instance
    And the viewer stops answering requests shortly afterwards

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The stop route refuses any method other than POST
    # Behaviour: MG-API-15
    Given a viewer is running for a workspace
    When a client sends a GET request to the stop route
    Then the viewer answers 405 with the text POST required
    And the viewer keeps answering requests

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Unknown names are not found and static assets match exact names
    # Behaviour: MG-API-16
    Given a viewer is running for a workspace
    When a client requests the viewer path "<name>"
    Then the viewer answers <status>

    Examples:
      | name        | status |
      | api/unknown | 404    |
      | APP.JS      | 404    |
      | app.js      | 200    |