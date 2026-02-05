/**
 * Browser Console Helper for Testing API Endpoints
 *
 * Paste this into your browser console when logged into the app.
 * It will give you an ID token you can use to test authenticated endpoints.
 */

async function getIdToken() {
  // Access the auth instance from the window (if exported) or from the module
  const { auth } = await import('/src/lib/firebase.ts');

  const user = auth.currentUser;

  if (!user) {
    console.error('❌ No user logged in');
    return null;
  }

  console.log('✅ Logged in as:', user.email);
  console.log('   UID:', user.uid);

  const token = await user.getIdToken();

  console.log('\n📋 ID Token (copy this):');
  console.log('='.repeat(60));
  console.log(token);
  console.log('='.repeat(60));

  console.log('\n🧪 Test API endpoint:\n');
  console.log(`curl -X GET https://us-central1-engr49x-kspt.cloudfunctions.net/api/capte_standards_v2 \\
  -H "Authorization: Bearer ${token}"`);

  return token;
}

// Make it globally available
window.getIdToken = getIdToken;

console.log('✅ Helper loaded! Run: getIdToken()');
