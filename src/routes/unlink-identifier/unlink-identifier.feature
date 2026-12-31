Feature: Unlink identifier
  Removes links between two identifiers. Idempotent: 200 whether or not
  anything matched. The idx anchor is never removed by an unlink.

  Scenario: Unlinking two linked identifiers removes the link
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I unlink the "app" identifier from the "wallet" service
    Then the response status is 200
    And the response body has fields "unlinked"
    And the link no longer exists in the database

  Scenario: Unlinking identifiers that are not linked is idempotent
    When I unlink an unknown "app" identifier from the "wallet" service
    Then the response status is 200
    And the response body has fields "unlinked"

  Scenario: Unlinking to the idx service is rejected by the Lambda
    When I unlink an "app" identifier from the "idx" service
    Then the response status is 400
    And the response body has error code "BAD_REQUEST"

  Scenario: Empty service path parameter is rejected by API Gateway
    When I unlink "" identifier from the "wallet" service using serviceId "s1"
    Then the response status is 403

  Scenario: A failed unlink due to validation does not alter the database
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I unlink an "app" identifier from the "idx" service
    Then the response status is 400
    And the link still exists in the database
