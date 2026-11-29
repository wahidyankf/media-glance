Feature: Theme
  The viewer opens in the system light or dark mode, remembers a manual choice, and recolours content to match.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The page opens in the system mode when no choice is saved
    # Behaviour: MG-THEME-01
    Given no theme choice is saved for this origin
    And the system prefers <system> mode
    When the user opens the viewer
    Then the page is in <system> mode

    Examples:
      | system |
      | light |
      | dark |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A saved light or dark choice overrides the system preference
    # Behaviour: MG-THEME-02
    Given the saved theme choice for this origin is light
    And the system prefers dark mode
    When the user opens the viewer
    Then the page is in light mode

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: An invalid saved theme value falls back to the system preference
    # Behaviour: MG-THEME-02
    Given the saved theme value for this origin is sepia
    And the system prefers dark mode
    When the user opens the viewer
    Then the page is in dark mode

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The header button names the mode it switches to
    # Behaviour: MG-THEME-03
    Given the viewer is in <mode> mode
    When the user looks at the header theme button
    Then the button reads <label>

    Examples:
      | mode | label |
      | light | Dark mode |
      | dark | Light mode |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Clicking the theme button saves the choice for this origin
    # Behaviour: MG-THEME-04
    Given the viewer is in light mode
    When the user presses the theme button
    Then the page is in dark mode
    And after the page is reloaded it opens in dark mode

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Switching the theme keeps the file, scroll position, zoom, pan and expanded view
    # Behaviour: MG-THEME-05
    Given a document shows an image zoomed in and panned, and the page is scrolled
    When the user presses the theme button
    Then the same document, scroll position, image zoom and pan are kept

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Mermaid diagrams are redrawn in the colours of the new mode
    # Behaviour: MG-THEME-06
    Given the viewer is in light mode and a document shows a mermaid diagram
    When the user presses the theme button
    Then the diagram text colour is #e0e8f2

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Images keep their own colours after a theme switch
    # Behaviour: MG-THEME-07
    Given the viewer is in light mode and a document shows a PNG image
    When the user presses the theme button
    Then the image is not inverted and keeps its own colours

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Syntax highlight colours switch with the theme
    # Behaviour: MG-THEME-08
    Given the viewer is in light mode and a Go file is shown highlighted
    When the user presses the theme button
    Then the highlight colours change to the dark mode set