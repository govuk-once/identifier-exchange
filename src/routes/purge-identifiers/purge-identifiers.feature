Feature: Purge identifiers
  Removes the idx anchor for an anchoring-domain identifier and every link in
  its group, including their attributes. Only anchoring domains ("app", "web")
  have an idx anchor. Idempotent: 200 whether or not anything matched.

  Scenario: Purging an anchored identifier removes the whole group
    Given I have linked a new "app" identifier to a new "wallet" identifier
    When I purge the "app" domain identifier
    Then the response status is 200
    And the response body has fields "purged,idxId,deletedCount"
    And the group no longer exists in the database

  Scenario: Purging an identifier with no group is idempotent
    When I purge an unknown "app" domain identifier
    Then the response status is 200
    And the response body has fields "purged,idxId,deletedCount"

  Scenario: A non-UUID domainId is rejected by the Lambda
    When I purge the "app" domain with domainId "not-a-uuid"
    Then the response status is 400
    And the response body has error code "BAD_REQUEST"

  Scenario: A non-anchoring domain is rejected by the Lambda
    When I purge the "wallet" domain with domainId "00000000-0000-4000-8000-000000000001"
    Then the response status is 400
    And the response body has error code "BAD_REQUEST"
