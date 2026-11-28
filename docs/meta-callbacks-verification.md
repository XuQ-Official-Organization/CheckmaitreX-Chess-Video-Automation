# Meta callback implementation verification

This branch adds the Meta Facebook Login deauthorization and data-deletion callback handlers.

## Endpoints

- `POST /meta/deauthorize`
- `POST /meta/data-deletion`
- `GET /meta/data-deletion/status?code=<confirmation_code>`

All callback POST requests must contain Meta's `signed_request` form field. The Worker verifies its HMAC-SHA256 signature with the `META_APP_SECRET` secret before changing data.

## Data association

During Facebook OAuth, the app-scoped Facebook user ID is stored in the encrypted-account record's `extra` metadata alongside the Page ID. Callback processing only removes the Facebook connection when that stored owner ID exactly matches the signed request's `user_id`.

On a matching request, the handler deletes:
- The Facebook Page connection and its stored encrypted access token.
- Facebook publishing history rows.
- Pending Facebook OAuth state rows.

It does not delete shared generated videos or records for other platforms because the current schema does not associate those resources with an individual Facebook user.

Existing Facebook connections created before this branch will not have the owner ID in their metadata. Those accounts must be reconnected through Facebook OAuth after the code is deployed. Until then, a callback will fail closed rather than claim that deletion completed without being able to identify the owner.

## Database migration

Apply `migrations/0002_meta_data_deletion_requests.sql` to the target D1 database before deploying this branch. The migration only creates the deletion-status table and index; it does not drop or rewrite existing tables.

## Verification required before configuration

1. Run the repository typecheck and automated tests.
2. Apply the migration to a non-production test database.
3. Test valid and invalid signatures for both POST routes.
4. Test that a matching Facebook user is disconnected and a non-matching user changes nothing.
5. Test the returned `url` and `confirmation_code`, then verify the status endpoint.
6. Confirm that no other platform account or shared video data is removed.
7. Deploy only after explicit production approval.

Do not enter the callback URLs in Meta settings until the migration and deployed Worker have both been verified.
