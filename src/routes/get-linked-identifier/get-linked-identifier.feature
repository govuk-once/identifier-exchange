Feature: Get linked identifier
  Returns the link between two specific identifiers, with any decrypted attributes.
  Returns 404 when no (unexpired) link exists between the pair.

  Scenario: Returns the link when the two identifiers are linked
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I check the link between the "app" and "wallet" identifiers
    Then the response status is 200
    And the response body has fields "id,service,serviceId,linkedService,linkedServiceId,createdAt,attributes"

  Scenario: Returns 404 when the identifiers are not linked
    When I check the link between unknown "app" and "wallet" identifiers
    Then the response status is 404
    And the response body has error code "NOT_FOUND"

  Scenario: Empty service path parameter is rejected by API Gateway
    When I check the link between "" and "wallet" using serviceId "s1" and linkedServiceId "l1"
    Then the response status is 403

  Scenario: Empty linkedService path parameter is rejected by API Gateway
    When I check the link between "app" and "" using serviceId "s1" and linkedServiceId "l1"
    Then the response status is 403
