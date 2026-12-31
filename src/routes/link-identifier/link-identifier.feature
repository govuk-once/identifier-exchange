Feature: Link identifier
  A service links its identifier for a person to another service's identifier
  for the same person. Linking is idempotent.

  Scenario: Linking two new identifiers creates the link
    When I link a new "app" identifier to a new "wallet" identifier
    Then the response status is 201
    And the response body has fields "id,service,serviceId,linkedService,linkedServiceId,createdAt"

  Scenario: Linking the same identifiers again is recognised
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I link them again
    Then the response status is 200

  Scenario: Linking creates the record in the database
    When I link a new "app" identifier to a new "wallet" identifier
    Then the response status is 201
    And the link exists in the database

  Scenario: A failed link due to validation does not write to the database
    When I attempt to link with an empty serviceId
    Then the response status is 400
    And the response body has error code "BAD_REQUEST"
    And no link was written to the database for the last attempt

  Scenario: Linking to the idx service directly is rejected by the Lambda
    When I attempt to link to the reserved "idx" service
    Then the response status is 400
    And the response body has error code "BAD_REQUEST"

  Scenario: Linking with a past TTL is rejected
    When I attempt to link with a TTL in the past
    Then the response status is 400
    And the response body has error code "BAD_REQUEST"

  Scenario: Duplicate links are prevented by a unique index
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I link them again
    Then the response status is 200
    And exactly one link row exists in the database for that pair
