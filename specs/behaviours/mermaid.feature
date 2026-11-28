Feature: Mermaid diagrams
  Fenced mermaid blocks are drawn as diagrams in the document, with theme colours and clear errors.

  Scenario: A fenced mermaid block is shown as a rendered diagram
    # Behaviour: MG-MERMAID-01
    Given a document holds a fenced mermaid block with a flowchart of two nodes
    When the user opens the document
    Then the block shows a rendered diagram

  Scenario: A page without a diagram does not load the diagram renderer
    # Behaviour: MG-MERMAID-02
    Given a document holds no mermaid block
    When the user opens the document
    Then the diagram renderer is not requested

  Scenario: Diagrams are rendered at the Mermaid strict security level
    # Behaviour: MG-MERMAID-02
    Given a document holds a fenced mermaid block
    When the user opens the document
    Then the diagram renderer runs at the strict security level

  Scenario: Diagram labels are drawn in semibold Source Sans 3
    # Behaviour: MG-MERMAID-03
    Given a document holds a fenced mermaid block with a flowchart
    When the user opens the document
    Then the diagram labels are drawn in Source Sans 3 at weight 600

  Scenario Outline: Diagram text colour follows the light or dark theme
    # Behaviour: MG-MERMAID-04
    Given the viewer is in <theme> mode
    And a document holds a fenced mermaid block
    When the user opens the document
    Then the diagram text colour is <colour>

    Examples:
      | theme | colour |
      | light | #24292f |
      | dark | #e0e8f2 |

  Scenario: A diagram that cannot be drawn shows the render error and its source
    # Behaviour: MG-MERMAID-05
    Given a document holds a fenced mermaid block that is not valid Mermaid
    When the user opens the document
    Then the block shows Diagram could not be rendered with the error message
    And the block still shows the source text

  Scenario: Every diagram shows the load error when the diagram renderer cannot load
    # Behaviour: MG-MERMAID-06
    Given the diagram renderer fails to load
    And a document holds two fenced mermaid blocks
    When the user opens the document
    Then both blocks show the load error in the error colour instead of a diagram

  Scenario: An explicit fill on an ER entity applies to every attribute row
    # Behaviour: MG-MERMAID-07
    Given a document holds an ER diagram whose CUSTOMER entity has an explicit fill colour
    When the user opens the document
    Then every attribute row of CUSTOMER has that fill

  Scenario: A math label written in Mermaid syntax is set in STIX Two Math
    # Behaviour: MG-MERMAID-08
    Given a document holds a fenced mermaid block with a math label written in Mermaid syntax
    When the user opens the document
    Then the math label is set in the STIX Two Math font

  Scenario: Dollar sign math in ordinary Markdown is shown as written
    # Behaviour: MG-MERMAID-09
    Given a Markdown paragraph holds the text $x^2$ outside any mermaid block
    When the user opens the document
    Then the text is shown as written with its dollar signs and no formula
