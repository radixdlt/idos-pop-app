import { getIdOSConsumer } from "@/lib/consumer-config";
import { NextRequest } from "next/server";

/**
 * Backend API route to verify a user's credential
 * This runs on the server and has access to your consumer keys
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> }
) {
  try {
    const userId = (await params).userId;
    const dataId = request.nextUrl.searchParams.get("dataId");

    if (!dataId) {
      return Response.json({ error: "dataId is required" }, { status: 400 });
    }

    // Initialize the consumer SDK with your backend keys
    const consumer = await getIdOSConsumer();

    // Get the access grants for the shared credential copy.
    // With @idos-network/consumer v4, getAccessGrants() no longer accepts a
    // data_id filter; the dedicated getAccessGrantsForCredential() lookup is
    // the replacement. Keep the user scoping by only accepting grants owned
    // by the user in the route path.
    let grants;
    try {
      const grantsForCredential = await consumer.getAccessGrantsForCredential(dataId);
      grants = grantsForCredential?.filter(
        (grant) => grant.ag_owner_user_id === userId
      );
    } catch (sdkError: any) {
      const errorDetails = `
idOS Consumer SDK Error
Method: consumer.getAccessGrantsForCredential()
Parameters: { user_id: "${userId}", data_id: "${dataId}" }
Error: ${sdkError.message}
Stack: ${sdkError.stack}
      `.trim();

      console.error("[Backend API] idOS Consumer SDK Error:", errorDetails);
      throw new Error(`idOS Consumer SDK getAccessGrantsForCredential() failed: ${sdkError.message}`);
    }

    if (!grants || grants.length === 0) {
      return Response.json(
        { error: "No access grant found for this credential" },
        { status: 404 }
      );
    }

    // Use the most recent grant (grants are typically returned newest first)
    const grant = grants[0];

    if (!grant) {
      return Response.json(
        {
          error: "No access grant found for this credential",
          availableGrants: grants.map(g => g.data_id)
        },
        { status: 404 }
      );
    }

    // Retrieve and decrypt the credential content
    const credentialContent = await consumer.getCredentialSharedContentDecrypted(grant.data_id);

    if (!credentialContent) {
      return Response.json(
        { error: "Could not retrieve credential content" },
        { status: 404 }
      );
    }

    // Parse the credential (it's typically a W3C Verifiable Credential in JSON format)
    const credentialData = JSON.parse(credentialContent);

    // Return the verification result
    return Response.json({
      verified: true,
      credentialData,
      grant: {
        id: grant.id,
        dataId: grant.data_id,
        grantee: grant.ag_grantee_wallet_identifier,
        owner: grant.ag_owner_user_id,
        lockedUntil: grant.locked_until,
      },
    });
  } catch (error: any) {
    const errorMessage = error.message || "Failed to verify credential";

    // Check for array access errors (different browsers phrase it differently)
    // Chrome/Firefox: "Cannot read properties of undefined (reading '0')"
    // Safari/iOS: "undefined is not an object (evaluating 'e[0]')"
    const isArrayAccessError = errorMessage.includes("reading '0'") ||
                               (errorMessage.includes("evaluating") && errorMessage.includes("[0]"));

    if (isArrayAccessError) {
      console.error("[Backend API: verify-credential] Detected undefined array access error:", error);
      console.error("[Backend API: verify-credential] This likely means consumer.getAccessGrantsForCredential returned undefined or malformed data");
    } else {
      console.error("[Backend API: verify-credential] Error:", error);
    }

    return Response.json(
      { error: `[Backend: verify-credential] ${errorMessage}` },
      { status: 500 }
    );
  }
}
