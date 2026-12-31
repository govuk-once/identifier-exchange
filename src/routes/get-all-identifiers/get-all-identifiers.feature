Feature: Get all identifiers
  Returns every linked identifier for a given service identifier.
  Requires at least one link to exist; returns 404 otherwise.

  Scenario: Returns all linked identifiers for a known identifier
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I get all identifiers for the "app" identifier
    Then the response status is 200
    And the response body has fields "service,serviceId,linkedIdentifiers"
    And the response contains at least one linked identifier

  Scenario: Returns 404 when the identifier has no links
    When I get all identifiers for an unknown "app" identifier
    Then the response status is 404
    And the response body has error code "NOT_FOUND"

  Scenario: Providing scopeId without scope is rejected
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I get all identifiers for the "app" identifier with scopeId "x" but no scope
    Then the response status is 400
    And the response body has error code "BAD_REQUEST"

  Scenario: Returns scoped links when scope is provided
    Given I have linked a new "app" identifier to a new "wallet" identifier with scope "device" and scopeId "d1"
    When I get all identifiers for the "app" identifier with scope "device" and scopeId "d1"
    Then the response status is 200
    And the response contains at least one linked identifier
