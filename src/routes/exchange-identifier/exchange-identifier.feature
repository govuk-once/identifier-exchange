Feature: Exchange identifier
  A service exchanges one of its identifiers for the linked identifier in another service.
  The exchange follows unscoped links only and returns exactly one result.

  Scenario: Exchanging a linked identifier returns the other service's identifier
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I exchange the "app" identifier for its "wallet" identifier
    Then the response status is 200
    And the response body has fields "service,serviceId,linkedService,exchangedId,exchangedService,createdAt,attributes"

  Scenario: Exchanging an identifier with no link returns 404
    When I exchange an unknown "app" identifier for its "wallet" identifier
    Then the response status is 404
    And the response body has error code "NOT_FOUND"

  Scenario: Empty service path parameter is rejected by API Gateway
    When I exchange "" for its "wallet" identifier using serviceId "some-id"
    Then the response status is 403

  Scenario: Empty linkedService path parameter is rejected by API Gateway
    When I exchange "app" for its "" identifier using serviceId "some-id"
    Then the response status is 403
