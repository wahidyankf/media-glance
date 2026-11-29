Feature: Media viewer
  Images, PDFs, audio, video and unsupported files are shown in the document panel with their own controls.

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: An image file is shown as an image
    # Behaviour: MG-MEDIA-01
    Given the workspace holds <file>
    When the user opens <file>
    Then the document shows <file> as an image

    Examples:
      | file |
      | photo.png |
      | diagram.svg |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A PDF file is shown in an embedded frame titled with its name
    # Behaviour: MG-MEDIA-02
    Given the workspace holds report.pdf
    When the user opens report.pdf
    Then the document shows an embedded PDF frame titled report.pdf

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Audio and video files get the browser player controls
    # Behaviour: MG-MEDIA-03
    Given the workspace holds <file>
    When the user opens <file>
    Then the document shows the browser player controls for <file>

    Examples:
      | file |
      | clip.mp3 |
      | clip.mp4 |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Each image keeps its own zoom, pan and expanded state
    # Behaviour: MG-MEDIA-04
    Given a document shows two images, first.png and second.png
    When the user zooms in on first.png
    Then second.png is still at 100 percent of fit

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Each zoom step multiplies the image size by 1.25
    # Behaviour: MG-MEDIA-05
    Given a 400 by 300 pixel image shown at fit in a larger window
    When the user zooms in once
    Then the image is drawn at 500 by 375 pixels

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Zoom stops at 25 percent and 800 percent of fit
    # Behaviour: MG-MEDIA-05
    Given a 400 by 300 pixel image shown at fit in a larger window
    When the user zooms <direction> <times> times
    Then the zoom readout shows <readout>

    Examples:
      | direction | times | readout |
      | in | 10 | 800 percent |
      | out | 10 | 25 percent |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: The zoom readout shows the size as a percent of fit
    # Behaviour: MG-MEDIA-06
    Given a 400 by 300 pixel image shown at fit in a larger window
    And the zoom readout shows 100 percent
    When the user zooms in once
    Then the zoom readout shows 125 percent

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: The zoom button for a direction is disabled at its limit
    # Behaviour: MG-MEDIA-06
    Given the image is zoomed to its <limit> limit
    Then the <button> button is disabled

    Examples:
      | limit | button |
      | 25 percent | Zoom out |
      | 800 percent | Zoom in |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Fit resets the zoom and the scroll position
    # Behaviour: MG-MEDIA-07
    Given the image is zoomed in several times and scrolled away from its top left corner
    When the user presses Fit
    Then the zoom readout shows 100 percent
    And the image is scrolled back to its top left corner

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Fit never enlarges an image past its natural size
    # Behaviour: MG-MEDIA-07
    Given a 400 by 300 pixel image in a window much larger than the image
    When the user presses Fit
    Then the image is drawn at 400 by 300 pixels

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Expand opens the image in a modal view
    # Behaviour: MG-MEDIA-08
    Given a document shows an image
    When the user presses Expand
    Then the image is shown in a modal view
    And the Expand button reads Close

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: Escape or the Close button returns the image to the document and restores focus
    # Behaviour: MG-MEDIA-08
    Given the image is shown in the expanded modal view
    When the user <action>
    Then the modal view closes and the image is back in the document
    And focus is on the Expand button

    Examples:
      | action |
      | presses Escape |
      | presses the Close button |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: Zoom and expanded state survive a refresh of the same file
    # Behaviour: MG-MEDIA-09
    Given the image is zoomed to 125 percent and shown in the expanded view
    When the file is saved again and the viewer refreshes
    Then the image is still at 125 percent in the expanded view

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario Outline: An unsupported or binary file offers only a download
    # Behaviour: MG-MEDIA-10
    Given the workspace holds <file>
    When the user opens <file>
    Then the document says This file is available to download.

    Examples:
      | file |
      | data.bin |
      | archive.zip |

  # Exemption(e2e): this local tool has no hosted deployment or third-party service, and the behaviour runs entirely on the executing machine; alternative-proof: test:integration
  @e2e-exempt
  Scenario: A media file keeps a Download file link beside its player
    # Behaviour: MG-MEDIA-11
    Given the workspace holds clip.mp4
    When the user opens clip.mp4
    Then the document offers a Download file link
