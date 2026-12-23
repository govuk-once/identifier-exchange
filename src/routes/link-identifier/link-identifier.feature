Feature: Link identifier
  A service links its identifier for a person to another service's identifier
  for the same person. Linking is idempotent.

  Scenario: Linking two new identifiers creates the link
    When I link a new "app" identifier to a new "wallet" identifier
    Then the response status is 201

  Scenario: Linking the same identifiers again is recognised
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I link them again
    Then the response status is 200
